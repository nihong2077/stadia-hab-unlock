/**
 * 在浏览器里把固件写进 Stadia 手柄 —— 不跳外部页面。
 *
 * 三段路（和 stadia-flash-cli 的协议逐条对齐）：
 *   1. SDP（1FC9:0135，HID 帧 0x01 命令 / 0x02 数据）
 *      把 restricted_ivt_flashloader.bin 写进 0x20000000，然后跳到 0x20000400。
 *   2. 手柄重新枚举成 flashloader（15A2:0073）。
 *   3. flashloader 命令：读 MCU/Flash 型号 → 配好 FlexSPI → 擦分区 → 512 字节一帧写镜像 → 复位。
 *
 * 全程走 WebHID：这两个设备在 Windows 上都是 HIDClass 驱动，
 * WebUSB 会被 Chrome 当成受保护接口类（bInterfaceClass=3）拒掉。
 */

/** 日志与提示的双语包装：界面加载时注入 window.__L，未注入时退回中文。 */
const L = (zh, en) => (typeof window.__L === "function" ? window.__L(zh, en) : zh);

const SDP_IDS = { vendorId: 0x1fc9, productId: 0x0135 };
const FL_IDS = { vendorId: 0x15a2, productId: 0x0073 };

const SDP_WRITE_FILE = 0x0404;
const SDP_JUMP_ADDRESS = 0x0b0b;

/* flashloader 命令码，与 flashloader.py 的常量一一对应 */
const CMD = {
  eraseRegion: 0x02,
  readMemory: 0x03,
  writeMemory: 0x04,
  fillMemory: 0x05,
  reset: 0x0b,
  configureMemory: 0x11,
};
const RESP_GENERIC = 0xa0;
const RESP_READ = 0xa3;

const CHUNK_SDP = 1024;
const CHUNK_WRITE = 512;
const ERASE_CHUNK = 0x4000;

/* 这台机器 + 这把刷子上的实测速率：擦一块 16 KB 约 0.27 秒（≈60 KB/s），
   写一帧 512 B 约 1.5 毫秒（≈330 KB/s）。只在还没测出速率时用来给"预计剩余"，
   一跑起来就换成本次实测值 —— 宁可数字跳一下，也不要拿常数糊弄人。 */
const RATE_UPLOAD = 300 * 1024;
const RATE_ERASE = 60 * 1024;
const RATE_WRITE = 330 * 1024;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 给任何 await 套一个硬超时。
 *
 * 设备重枚举（SDP → flashloader）的瞬间，旧句柄既不会 resolve 也不会 reject，
 * WebHID 的 open()/sendReport() 就这么一直挂着 —— 界面看起来"卡住了、没进度、没报错"。
 * 所有碰设备的调用都必须能自己认输，否则整个刷写流程会无声无息地死在某一行上。
 */
function withTimeout(p, ms, what) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what}超时（${ms} ms 没反应）`)), ms);
    Promise.resolve(p).then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** 从现在起还要多少秒：优先按本次实测速率外推，样本太少才退回归一化的常数。 */
function etaBy(done, total, startedAt, fallbackRate) {
  const left = Math.max(0, total - done);
  if (!left) return 0;
  const spent = (Date.now() - startedAt) / 1000;
  const rate = done > 0 && spent > 0.8 ? done / spent : fallbackRate;
  return left / (rate || fallbackRate);
}

/** 收到的报告统一成 Uint8Array（WebHID 的 e.data 是 DataView）。 */
function toBytes(view) {
  if (view instanceof Uint8Array) return view;
  if (view instanceof ArrayBuffer) return new Uint8Array(view);
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}

/** 收 HID 输入报告的队列。WebHID 是事件驱动的，这里攒成一个可以按帧取的队列。 */
class Reports {
  constructor(device, padTo) {
    this.device = device;
    // Windows 的 HID 栈按描述符长度校验：写进去的字节数必须正好是
    // 「1 字节报告 ID + 报告数据」。sendReport 的 data 不含那个 ID，所以 padTo 是
    // 报告总长减 1：SDP 1024（总长 1025）、flashloader 1014（总长 1015）。
    // 长度必须由「当前这段协议」决定，不能问 device.vendorId ——
    // 重枚举之后旧对象还报着老的 VID，按它算出来的长度是错的。
    this.padTo = padTo;
    this.queue = [];
    this.waiters = [];
    this.onReport = (e) => {
      // WebHID 给的 e.data 是 DataView，没有 slice/subarray；
      // 统一转成 Uint8Array，后面的解析才用得上。
      const item = { id: e.reportId, data: toBytes(e.data) };
      const w = this.waiters.shift();
      if (w) w(item);
      else this.queue.push(item);
    };
    device.addEventListener("inputreport", this.onReport);
  }

  detach() {
    try { this.device.removeEventListener("inputreport", this.onReport); } catch (_) { /* 已经关掉了 */ }
  }

  /** 取一帧；超时返回 null。 */
  async next(timeout = 8000) {
    if (this.queue.length) return this.queue.shift();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const i = this.waiters.indexOf(fn);
        if (i >= 0) this.waiters.splice(i, 1);
        resolve(null);
      }, timeout);
      const fn = (item) => { clearTimeout(timer); resolve(item); };
      this.waiters.push(fn);
    });
  }

  async send(id, payload) {
    let out = payload;
    if (out.byteLength < this.padTo) {
      out = new Uint8Array(this.padTo);
      out.set(payload.subarray ? payload.subarray(0, this.padTo) : payload, 0);
    } else if (out.byteLength > this.padTo) {
      out = payload.subarray(0, this.padTo);
    }
    // 句柄已失效时 sendReport 可能永远不 settle（实测就是卡在这一行）。
    await withTimeout(this.device.sendReport(id, out), 8000, L("发送命令", "send command"));
  }
}

/* ---------------------------------------------------------------- SDP 阶段 */

const isSdp = (d) => d.vendorId === SDP_IDS.vendorId && d.productId === SDP_IDS.productId;
const isFl = (d) => d.vendorId === FL_IDS.vendorId && d.productId === FL_IDS.productId;

/** 已经授权过的设备：读它不用弹窗，也不需要用户手势。 */
async function knownHid() {
  try { return await navigator.hid.getDevices(); } catch (_) { return []; }
}

async function usable(dev) {
  try {
    if (!dev.opened) await dev.open();
    return true;
  } catch (_) {
    try { await dev.close(); } catch (_) { /* 已经没了 */ }
    return false;
  }
}

/** 在「已授权」的设备里挑一个现在真能打开的手柄，按 PID 分阶段。 */
async function findAuthorized(pred) {
  const list = (await knownHid()).filter(pred);
  for (const dev of list) {
    if (await usable(dev)) return dev;
  }
  return null;
}

/**
 * 认出设备现在在哪一段：只信「真的能打开」的句柄。
 *
 * 不能只看 navigator.hid.getDevices() 里有没有 PID：重枚举之后旧对象还留在
 * 列表里，open() 不报错但发出去没人应 —— 会被误判成"还在 SDP"，然后一路超时。
 * 所以每个候选都真开一次（1.5 秒上限），开不动的当作已经没了。
 */
async function stageNow(exclude) {
  const list = (await knownHid()).filter((d) => d !== exclude);
  for (const dev of list.filter(isFl)) {
    if (await usableWithin(dev, 1500)) return "fl";
  }
  for (const dev of list.filter(isSdp)) {
    if (await usableWithin(dev, 1500)) return "sdp";
  }
  return null;
}

/** usable() 的超时版：设备消失时 open() 会一直挂着不 settle。 */
async function usableWithin(dev, ms) {
  try {
    return await withTimeout(usable(dev), ms, "probe");
  } catch (_) {
    return false;
  }
}

/**
 * 跳转之后等手柄变成 flashloader。
 *
 * 官方 CLI 的做法：**关掉旧句柄 → 等 1 秒 → 按新的 VID/PID 重新找设备、新开一个**。
 * 浏览器这边必须照抄，理由是：
 *   1. 旧对象是 SDP 那一支，它的报告长度是 1024（总长 1025），而 flashloader 是 1014
 *      拿旧对象发包设备根本不认；
 *   2. 对已经消失的句柄，open()/sendReport() 会一直挂着不 settle（不是抛错），
 *      于是整个流程无声无息地死掉 —— 这就是"日志停在 ③、没有进度、没有报错"的根因。
 *
 * getDevices() 只能看到「本页面授权过」的设备，所以第一次刷写时它永远看不到
 * 刚出生的 15A2:0073 —— 这种情况不能干等，得立刻请用户点按钮授权。
 */
async function waitForFlashloader({ deadline = 25000, exclude = null, onTick, onNote } = {}) {
  const t0 = Date.now();
  let lastTick = -2000;
  let stage = null;
  while (Date.now() - t0 < deadline) {
    // 排除刚失效的 SDP 句柄：设备没了它也不会报错，会把结论带偏成"还在 SDP"。
    stage = await stageNow(exclude);
    const elapsed = Date.now() - t0;

    if (stage === "fl") {
      // 系统层已经是 flashloader 了。若这一页以前授权过它就是直接可用，
      // 没有授权就立刻要用户点一下 —— 再等下去也不会自己出现。
      for (let i = 0; i < 3; i++) {
        const dev = await findAuthorized(isFl);
        if (dev) return { dev, stage };
        await sleep(500);
      }
      if (onNote) onNote(L("系统里已经是 flashloader（15A2:0073）了，但这一页还没拿到它", "the device is already a flashloader (15A2:0073), but this page has no handle yet"));
      return { need: true, stage };
    }

    if (onTick && elapsed - lastTick >= 2000) {
      lastTick = elapsed;
      onTick(elapsed, stage);
    }
    await sleep(350);
  }
  return { need: true, stage, timeout: true };
}

/**
 * 认出设备现在在哪一段，然后从那里接上。
 *
 * 弹窗只列当前真的存在的那一个，避免选错；确实判断不出来时两个都列。
 */
async function openStage() {
  if (!navigator.hid) throw new Error(L("这个浏览器没有 WebHID，请用 Chrome 或 Edge", "this browser has no WebHID; use Chrome or Edge"));

  const stage = await stageNow();
  const filters = stage === "fl" ? [FL_IDS]
    : stage === "sdp" ? [SDP_IDS]
    : [SDP_IDS, FL_IDS];
  const picked = await navigator.hid.requestDevice({ filters });
  const dev = picked && picked[0];
  if (!dev) throw new Error(L("没有选择设备", "no device selected"));
  if (isFl(dev)) return { stage: "fl", dev };
  if (isSdp(dev)) return { stage: "sdp", dev };
  throw new Error(L("选中的不是手柄（要 1FC9:0135 或 15A2:0073）", "that is not the controller (need 1FC9:0135 or 15A2:0073)"));
}

/** 供界面在一个真实点击里调用：把已在 flashloader 的手柄授权过来。 */
async function pickFlashloader() {
  if (!navigator.hid) return { ok: false, error: L("这个浏览器没有 WebHID", "this browser has no WebHID") };
  try {
    const picked = await navigator.hid.requestDevice({ filters: [FL_IDS, SDP_IDS] });
    const dev = picked && picked[0];
    if (!dev) return { ok: false, error: L("没有选择设备", "no device selected") };
    if (!isFl(dev)) return { ok: false, error: L("选中的不是 flashloader", "that is not the flashloader") };
    return { ok: true, device: dev };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function sdpCommand(io, type, address, count) {
  // struct.pack('>BHIBIIB', 1, type, address, 0, count, count, 0) —— 17 字节
  const buf = new ArrayBuffer(17);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8[0] = 1;
  dv.setUint16(1, type, false);
  dv.setUint32(3, address, false);
  u8[7] = 0;
  dv.setUint32(8, count, false);
  dv.setUint32(12, count, false);
  u8[16] = 0;
  await io.send(1, u8.subarray(1));  // 报告 ID 由 sendReport 带
}

async function sdpWriteFile(io, address, bytes, onProgress) {
  await sdpCommand(io, SDP_WRITE_FILE, address, bytes.length);
  for (let off = 0; off < bytes.length; off += CHUNK_SDP) {
    const chunk = new Uint8Array(CHUNK_SDP);
    chunk.set(bytes.subarray(off, off + CHUNK_SDP));
    await io.send(2, chunk);
    if (onProgress) onProgress(Math.min(off + CHUNK_SDP, bytes.length), bytes.length);
  }
  // 等到结果帧：0x03 是 HAB 状态，0x04 才是返回值
  for (;;) {
    const frame = await io.next(10000);
    if (!frame) throw new Error(L("等 flashloader 上传结果超时", "timed out waiting for the flashloader result"));
    if (frame.id === 0x04) {
      // 必须带上 byteOffset：WebHID 的 DataView 可能是某个更大缓冲区的一截。
      return new DataView(frame.data.buffer, frame.data.byteOffset, 4).getUint32(0, false);
    }
  }
}

async function sdpJump(io, address) {
  await sdpCommand(io, SDP_JUMP_ADDRESS, address, 0);
}

/* -------------------------------------------------------- flashloader 阶段 */

class Flashloader {
  constructor(device) {
    // 这一支永远按 flashloader 的报告长度来排队列/发数据，与对象上残留的 VID 无关。
    //
    // 长度是 **1014**，不是 1015：flashloader 的 HID 报告是「1 字节报告 ID + 1014 字节数据」，
    // 而 WebHID 的 sendReport(id, data) 里 data 不含那个 ID 字节。Python 那边 hidapi 的
    // 写缓冲是 1015 字节（第 0 字节当报告 ID 被 hidapi 摘掉），所以落到底层同样是 1014。
    // 按 1015 填会多发 1 字节，Chromium 直接拒收，连握手那条 CMD_READ 都发不出去——
    // 表现就是「拿到 flashloader 了，但握手失败」，什么都写不进去。
    this.io = new Reports(device, 1014);
    this.device = device;
  }

  async open() {
    if (!this.device.opened) await withTimeout(this.device.open(), 5000, L("打开 flashloader", "open flashloader"));
    return this;
  }

  /** <BBH> 头 + 数据；报告 ID 单独交给 sendReport。 */
  async frame(reportId, data) {
    const head = new Uint8Array(3);
    head[0] = 0;
    head[1] = data.length & 0xff;
    head[2] = (data.length >> 8) & 0xff;
    const payload = new Uint8Array(head.length + data.length);
    payload.set(head, 0);
    payload.set(data, head.length);
    await this.io.send(reportId, payload);
  }

  async readFrame(timeout = 8000) {
    const item = await this.io.next(timeout);
    if (!item) return null;
    const d = item.data;
    const size = d[1] | (d[2] << 8);
    return { id: item.id, body: d.slice(3, 3 + size) };
  }

  /** 一帧响应：tag/flags/保留/参数个数 + 若干 u32。返回是否还有后续。 */
  handle(body) {
    const tag = body[0];
    const flags = body[1];
    const n = body[3];
    const params = [];
    for (let i = 0; i < n; i++) {
      const off = 4 + i * 4;
      params.push(new DataView(body.buffer, body.byteOffset + off, 4).getUint32(0, true));
    }
    if (tag === RESP_GENERIC && params[0] !== 0) {
      throw new Error(`命令 0x${params[1].toString(16)} 失败，状态 0x${params[0].toString(16)}`);
    }
    if (tag === RESP_READ && params[0] !== 0) {
      throw new Error(`读内存失败，状态 0x${params[0].toString(16)}`);
    }
    return !!(flags & 1);
  }

  /** 收完整条响应；数据帧（0x04）拼起来返回。 */
  async response(timeout = 10000) {
    let data = new Uint8Array(0);
    for (;;) {
      const frame = await this.readFrame(timeout);
      if (!frame) throw new Error("等 flashloader 响应超时");
      if (frame.id === 0x03) {
        if (!this.handle(frame.body)) return data;
      } else if (frame.id === 0x04) {
        const merged = new Uint8Array(data.length + frame.body.length);
        merged.set(data, 0);
        merged.set(frame.body, data.length);
        data = merged;
      }
    }
  }

  async command(tag, flags, params) {
    const body = new Uint8Array(4 + params.length * 4);
    body[0] = tag;
    body[1] = flags;
    body[3] = params.length;
    const dv = new DataView(body.buffer);
    params.forEach((p, i) => dv.setUint32(4 + i * 4, p >>> 0, true));
    await this.frame(1, body);
  }

  async writeMemory(address, bytes, onProgress) {
    await this.command(CMD.writeMemory, 1, [address, bytes.length, 0]);
    await this.response();
    for (let off = 0; off < bytes.length; off += CHUNK_WRITE) {
      await this.frame(2, bytes.subarray(off, Math.min(off + CHUNK_WRITE, bytes.length)));
      if (onProgress) onProgress(Math.min(off + CHUNK_WRITE, bytes.length), bytes.length);
    }
    await this.response();
  }

  async eraseRegion(address, size, onProgress) {
    let left = size;
    let done = 0;
    while (left > 0) {
      const step = left > ERASE_CHUNK ? ERASE_CHUNK : left;
      await this.command(CMD.eraseRegion, 0, [address, step, 0]);
      await this.response();
      address += step;
      left -= step;
      done += step;
      if (onProgress) onProgress(done, size);
    }
  }

  async readMemory(address, size, timeout = 10000) {
    await this.command(CMD.readMemory, 0, [address, size, 0]);
    return this.response(timeout);
  }

  async read32(address, timeout = 10000) {
    const d = await this.readMemory(address, 4, timeout);
    if (d.length !== 4) return null;
    return new DataView(d.buffer, d.byteOffset, 4).getUint32(0, true);
  }

  async set32(address, value) {
    await this.command(CMD.fillMemory, 0, [address, 4, value >>> 0]);
    await this.response();
  }

  async configureMemory(memType, address) {
    await this.command(CMD.configureMemory, 0, [memType, address]);
    await this.response();
  }

  async reset() {
    await this.command(CMD.reset, 0, []);
    await this.response();
  }

  close() { this.io.detach(); }
}

/* ------------------------------------------------------------- FlashSPI 寄存器 */

async function flashRegister(fl, reg, value, mask = false) {
  if (mask) {
    const cur = await fl.read32(0x402a8000 + reg);
    if (cur === null) throw new Error("读 FlexSPI 寄存器失败");
    const next = cur | value;
    if (next === cur) return;
    value = next;
  }
  await fl.set32(0x402a8000 + reg, value);
}

/** 通过 FlexSPI 间接读一次（用来读 Flash 的 JEDEC ID）。 */
async function flexSpiRead32(fl, offset, size) {
  await flashRegister(fl, 0x80, 0x80000000, true);   // FLSHCR2 |= ...
  await flashRegister(fl, 0x14, 0x1e, true);         // INTR |= 0x1E
  await flashRegister(fl, 0xa0, offset);             // IPCR0
  await flashRegister(fl, 0xb8, 1);                  // IPRXFCR
  await flashRegister(fl, 0xbc, 1);                  // IPTXFCR
  await flashRegister(fl, 0xa4, size & 0xffff);      // IPCR1
  await flashRegister(fl, 0xb0, 1);                  // IPCMD
  const out = await fl.read32(0x402a8100);
  if (out === null) throw new Error(L("读 FlexSPI RFDR 失败", "cannot read FlexSPI RFDR"));
  return out;
}

/* ------------------------------------------------------------- 镜像信息解析 */

const PARTITIONS = [
  { lo: 0x60040000, hi: 0x60800000, name: "Application A", offset: 0x60040000, size: 0x7c0000, slot: 1 },
  { lo: 0x60840000, hi: 0x61000000, name: "Application B", offset: 0x60840000, size: 0x7c0000, slot: 2 },
  { lo: 0x60800000, hi: 0x60820000, name: "Bootloader A", offset: 0x60800000, size: 0x20000, slot: 3 },
  { lo: 0x60820000, hi: 0x60840000, name: "Bootloader B", offset: 0x60820000, size: 0x20000, slot: 4 },
];

/** 按镜像自己的 build info 决定写到哪个分区 —— 蓝牙固件和 OTA 都走这一套。 */
function inspectFirmware(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bootable = dv.getUint32(0, false) === 0xd1002041;
  const base = bootable ? 0x1400 : 0x400;
  const header = dv.getUint32(base, true);
  const size = dv.getUint32(base + 8, true);
  const footer = dv.getUint32(base + 0xfc, true);
  if (header !== 0x747315a2) throw new Error(L(`镜像头不对：0x${header.toString(16)}`, `bad image header: 0x${header.toString(16)}`));
  if (footer !== 0x4786cd88) throw new Error(L(`镜像尾不对：0x${footer.toString(16)}`, `bad image footer: 0x${footer.toString(16)}`));
  if (size !== 0x100) throw new Error(L("镜像 build info 长度不对", "bad build-info length in the image"));

  const reset = dv.getUint32(bootable ? 0x1004 : 0x4, true);
  const part = PARTITIONS.find((p) => reset >= p.lo && reset <= p.hi);
  if (!part) throw new Error(L(`认不出复位地址对应的分区：0x${reset.toString(16)}`, `cannot map the reset vector to a partition: 0x${reset.toString(16)}`));
  return { bootable, reset, ivtOffset: 0, ivtSize: 0x1000, partition: part };
}

/* ------------------------------------------------------------------ 主流程 */

async function fetchBytes(url) {
  const r = await fetch(url, { cache: "force-cache" });
  if (!r.ok) throw new Error(`取 ${url} 失败：HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/**
 * 打开一个 flashloader 句柄，并且真的握一次手（读 MCU ID）才算通。
 *
 * 「拿到了句柄」和「能发命令」是两件事：刚枚举出来的那几百毫秒里
 * sendReport 会被静默吞掉。这里重试三次，还不行就直接报错让用户选设备，
 * 绝不把"没反应"当成"正在刷"。
 */
async function openFlashloader(device, log) {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    const fl = new Flashloader(device);
    try {
      await fl.open();
      const mcu = await fl.read32(0x400d8260, 3000);
      if (mcu === null) throw new Error(L("回读长度不对", "read-back length mismatch"));
      return fl;
    } catch (err) {
      lastErr = err;
      fl.close();
      if (i < 2) {
        if (log) log(L(`   握手没通（${(err && err.message) || err}），重试 ${i + 2}/3…`, `   handshake failed (${(err && err.message) || err}), retry ${i + 2}/3…`));
        await sleep(700);
      }
    }
  }
  const e = new Error(L(`拿到 flashloader 了，但握手失败：${(lastErr && lastErr.message) || lastErr}`, `got the flashloader, but the handshake failed: ${(lastErr && lastErr.message) || lastErr}`));
  e.needFlashloader = true;
  throw e;
}

/**
 * 刷一份固件。返回 {ok, error}。
 * options: { bytes: Uint8Array, flDevice?, onLog(text), onProgress(0..1, label) }
 */
async function flashFirmware(options) {
  const log = options.onLog || (() => {});
  const progress = options.onProgress || (() => {});
  let sdpDevice = null;
  let fl = null;
  try {
    if (options.flDevice) {
      log(L("① 接着用手柄现在的 flashloader，跳过上传", "① using the current flashloader, skipping upload"));
      fl = await openFlashloader(options.flDevice, log);
      sdpDevice = null;
    } else {
      log(L("① 找手柄（SDP 或已在 flashloader 都能接上）", "① looking for the controller (SDP or flashloader)"));
      const st = await openStage();
      sdpDevice = st.dev;

      if (st.stage === "sdp") {
        if (!st.dev.opened) await withTimeout(st.dev.open(), 5000, L("打开 SDP 设备", "open SDP device"));
        log(L("② 把 flashloader 上传到 RAM（约 1 MB）", "② uploading flashloader to RAM (~1 MB)"));
        const sdpIo = new Reports(st.dev, 1024);
        const loader = await fetchBytes("loader/restricted_ivt_flashloader.bin");
        const upT0 = Date.now();
        await sdpWriteFile(sdpIo, 0x20000000, loader, (c, t) => {
          progress((c / t) * 0.15, "上传 flashloader", etaBy(c, t, upT0, RATE_UPLOAD) + 6);
        });
        await sdpJump(sdpIo, 0x20000400);
        sdpIo.detach();

        // 照抄官方 CLI：关掉 SDP 句柄 → 等 1 秒 → 按新 VID/PID 重新找一个句柄。
        // 复用旧对象那条路是走不通的（报告长度还是 1024，而且句柄失效后
        // open/sendReport 会一直挂着不返回）—— 之前"卡在 ③ 没动静"就是它。
        log(L("③ 手柄正在切到 flashloader…", "③ controller is switching to flashloader…"));
        progress(0.15, "切换 flashloader");
        await sleep(400);
        try { await withTimeout(st.dev.close(), 3000, L("关闭 SDP 设备", "close SDP device")); } catch (_) { /* 它自己已经断了 */ }
        sdpDevice = null;

        const wait = await waitForFlashloader({
          deadline: 9000,
          exclude: st.dev,
          onNote: (t) => log("   " + t),
          onTick: (ms, stage) => {
            const sec = Math.round(ms / 1000);
            if (stage === "sdp") log(L(`   还在 SDP…（${sec} 秒）`, `   still SDP… (${sec}s)`));
            else if (stage === "fw") log(L(`   手柄回到了正常固件（${sec} 秒）——跳转没生效`, `   back to normal firmware (${sec}s) — the jump did not take`));
            else log(L(`   等设备出现…（${sec} 秒）`, `   waiting for the device… (${sec}s)`));
            // 这一段通常在 2~5 秒内结束；把上限当成最坏情况报出去，别停在那儿不动。
            progress(0.15, L(`切换到 flashloader ${sec}s`, `switching to flashloader ${sec}s`), Math.max(0, 9 - sec));
          },
        });

        if (!wait.dev) {
          const e = new Error(
            wait.stage === "sdp"
              ? L("手柄一直停在 SDP，跳转到 flashloader 没生效。拔掉 USB 重来一次", "the controller stayed in SDP; the jump did not take. Unplug and start over")
              : wait.stage === "fw"
                ? L("手柄回到了正常固件，说明这次没进刷写模式。拔线，长按 Stadia 键 3 秒再走一遍", "the controller booted normally, so it never entered flashing mode. Unplug, hold Stadia for 3s, and retry")
                : L("手柄已经进了 flashloader，但浏览器还没拿到它，需要你点一下按钮选设备", "the flashloader is up but this page has no handle yet — click the button to pick the device"),
          );
          e.needFlashloader = wait.stage !== "sdp" && wait.stage !== "fw";
          throw e;
        }
        log(L(`   接上 flashloader（PID 15A2:0073）`, `   flashloader attached (PID 15A2:0073)`));
        fl = await openFlashloader(wait.dev, log);
      } else {
        log(L("   设备已经在 flashloader，跳过上传那一步", "   already in flashloader, skipping the upload"));
        fl = await openFlashloader(st.dev, log);
        sdpDevice = null;
      }
    }

    log(L("④ 识别硬件", "④ identifying hardware"));
    progress(0.15, "识别硬件", 3);
    const mcu = await fl.read32(0x400d8260);
    log(L(`   MCU：0x${(mcu || 0).toString(16)}`, `   MCU: 0x${(mcu || 0).toString(16)}`));

    const fcbVendor = await fetchBytes("loader/flashloader_fcb_get_vendor_id.bin");
    await fl.writeMemory(0x2000, fcbVendor);
    await fl.configureMemory(9, 0x2000);
    const flashId = await flexSpiRead32(fl, 0, 2);
    log(L(`   Flash ID：0x${flashId.toString(16)}`, `   Flash ID: 0x${flashId.toString(16)}`));

    if (flashId === 0x17ef) {
      const fcb = await fetchBytes("loader/flashloader_fcb_w25q128jw.bin");
      await fl.writeMemory(0x2000, fcb);
      await fl.configureMemory(9, 0x2000);
    } else if (flashId === 0x17c8) {
      await fl.set32(0x2000, 0xc0000206);
      await fl.configureMemory(9, 0x2000);
    } else {
      throw new Error(L(`不认识的 Flash 型号：0x${flashId.toString(16)}`, `unknown flash chip: 0x${flashId.toString(16)}`));
    }

    await fl.set32(0x400f8030, 0);
    await fl.set32(0x400f8034, 0);
    await fl.set32(0x400f8038, 0);

    log(L("⑤ 读取镜像并校验", "⑤ reading and checking the image"));
    progress(0.15, "读取镜像", 2);
    const fw = options.bytes instanceof Uint8Array ? options.bytes : toBytes(options.bytes);
    const info = inspectFirmware(fw);
    log(L(`   写到 ${info.partition.name}（0x${info.partition.offset.toString(16)}，${Math.round(fw.length / 1024)} KB）`, `   writing to ${info.partition.name} (0x${info.partition.offset.toString(16)}, ${Math.round(fw.length / 1024)} KB)`));

    // 时间预算：擦除按 16 KB 一块，写入按 512 B 一帧，用标定速率折算，
    // 有镜像大小就有个能看的预估，不用让用户干等着猜。
    const eraseBytes = Math.ceil(fw.length / ERASE_CHUNK) * ERASE_CHUNK;
    const planErase = eraseBytes / RATE_ERASE;
    const planWrite = fw.length / RATE_WRITE;
    log(L(`   预计：擦除约 ${Math.round(planErase)} 秒 + 写入约 ${Math.round(planWrite)} 秒`, `   estimate: erase ~${Math.round(planErase)}s + write ~${Math.round(planWrite)}s`));

    if (info.bootable) {
      log(L("⑥ 写 IVT 表", "⑥ writing the IVT"));
      const ivt = fw.subarray(info.ivtOffset, info.ivtOffset + info.ivtSize);
      await fl.eraseRegion(0x60001000, ivt.length);
      await fl.writeMemory(0x60001000, ivt);
    }

    log(L("⑦ 擦除分区（这一步最慢，占整个过程八成时间）", "⑦ erasing the partition (slowest step, ~80% of the time)"));
    const erT0 = Date.now();
    await fl.eraseRegion(info.partition.offset, fw.length, (c, t) => {
      // 剩余时间 = 本段还没擦完 + 后面整段写入，这样数字不会在切阶段时跳回大数。
      progress(0.15 + (c / t) * 0.25, L(`擦除 ${Math.round((c / t) * 100)}%`, `erasing ${Math.round((c / t) * 100)}%`),
        etaBy(c, t, erT0, RATE_ERASE) + planWrite);
    });

    log(L("⑧ 写入固件", "⑧ writing the firmware"));
    const wrT0 = Date.now();
    await fl.writeMemory(info.partition.offset, fw, (c, t) => {
      progress(0.4 + (c / t) * 0.58, L(`写入 ${Math.round((c / t) * 100)}%`, `writing ${Math.round((c / t) * 100)}%`),
        etaBy(c, t, wrT0, RATE_WRITE));
    });

    if (info.partition.slot === 1 || info.partition.slot === 2) {
      await fl.set32(0x400f8038, info.partition.slot);
    }

    log(L("⑨ 复位手柄", "⑨ resetting the controller"));
    progress(0.99, "复位", 2);
    try { await fl.reset(); } catch (_) { /* 复位会断连，等不到响应是正常的 */ }
    progress(1, "完成");
    return { ok: true, partition: info.partition.name };
  } catch (err) {
    const out = { ok: false, error: String((err && err.message) || err) };
    if (err && err.needFlashloader) out.need = "flashloader";
    return out;
  } finally {
    if (fl) fl.close();
    if (sdpDevice) { try { await sdpDevice.close(); } catch (_) { /* 忽略 */ } }
  }
}

window.FLASHER = { flash: flashFirmware, inspect: inspectFirmware, pickFlashloader, openStage, stageNow };
