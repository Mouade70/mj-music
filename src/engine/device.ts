// Signed-in device detection for the Admin panel.
//
// Privacy scope (mirrored in Terms/Privacy): only coarse, user-visible
// facts are recorded — device type, model when the browser exposes it,
// OS, browser and last-seen time. No IP address, no fingerprinting
// signals (canvas/fonts/hardware), no precise location. The stable id
// is a random UUID kept in localStorage so the same browser updates
// one row instead of creating a new one on every visit.

export type DeviceType = 'phone' | 'tablet' | 'laptop' | 'desktop';
export interface DeviceInfo {
  deviceId: string;
  deviceType: DeviceType;
  model: string;
  os: string;
  browser: string;
}

const DEVICE_ID_KEY = 'mj-device-id';

export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY) || '';
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

interface UaData {
  mobile?: boolean;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<Record<string, string>>;
}

/** Pure UA parsing (unit-tested). `hints` = UA Client Hints values when
 *  the browser offers them (Chromium); Safari/Firefox fall back to UA. */
export function parseDevice(
  ua: string,
  hints: { model?: string; platform?: string; platformVersion?: string; mobile?: boolean } = {},
  touchPoints = 0,
  screenWidth = 0,
): Omit<DeviceInfo, 'deviceId'> {
  const u = ua || '';
  let os = 'Unknown OS';
  let model = (hints.model || '').trim();
  let type: DeviceType = 'desktop';

  const iosVersion = u.match(/OS (\d+)[_.](\d+)/);
  if (/iPhone|iPod/.test(u)) {
    type = 'phone';
    os = `iOS${iosVersion ? ` ${iosVersion[1]}.${iosVersion[2]}` : ''}`;
    model = model || (/iPhone/.test(u) ? 'iPhone' : 'iPod touch');
  } else if (/iPad/.test(u) || (/Macintosh/.test(u) && touchPoints > 1)) {
    // iPadOS 13+ reports a Macintosh UA; multi-touch gives it away.
    type = 'tablet';
    os = `iPadOS${iosVersion ? ` ${iosVersion[1]}.${iosVersion[2]}` : ''}`;
    model = model || 'iPad';
  } else if (/Android/.test(u)) {
    const v = u.match(/Android (\d+(?:\.\d+)?)/);
    os = `Android${v ? ` ${v[1]}` : ''}`;
    type = /Mobile/.test(u) || hints.mobile ? 'phone' : 'tablet';
    if (!model) {
      // "Android 14; SM-S918B Build/…" / "Android 13; Pixel 7)"
      const m = u.match(/Android [^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/);
      if (m) model = m[1].trim();
    }
  } else if (/Windows NT/.test(u)) {
    const v = u.match(/Windows NT (\d+\.\d+)/);
    const pv = parseInt(hints.platformVersion || '', 10);
    os = pv >= 13 ? 'Windows 11' : v?.[1] === '10.0' ? 'Windows 10' : `Windows${v ? ` NT ${v[1]}` : ''}`;
    type = screenWidth > 0 && screenWidth < 1100 ? 'laptop' : 'desktop';
    model = model || 'Windows PC';
  } else if (/Macintosh|Mac OS X/.test(u)) {
    const v = u.match(/Mac OS X (\d+)[_.](\d+)/);
    os = `macOS${v ? ` ${v[1]}.${v[2]}` : ''}`;
    type = 'laptop';
    model = model || 'Mac';
  } else if (/CrOS/.test(u)) {
    os = 'ChromeOS';
    type = 'laptop';
    model = model || 'Chromebook';
  } else if (/Linux|X11/.test(u)) {
    os = 'Linux';
    type = screenWidth > 0 && screenWidth < 1100 ? 'laptop' : 'desktop';
    model = model || 'Linux PC';
  }
  if (hints.mobile && type === 'desktop') type = 'phone';

  let browser = 'Browser';
  const edge = u.match(/Edg(?:A|iOS)?\/(\d+)/);
  const opera = u.match(/OPR\/(\d+)/);
  const samsung = u.match(/SamsungBrowser\/(\d+)/);
  const firefox = u.match(/(?:Firefox|FxiOS)\/(\d+)/);
  const chrome = u.match(/(?:Chrome|CriOS)\/(\d+)/);
  const safari = u.match(/Version\/(\d+(?:\.\d+)?).*Safari/);
  if (edge) browser = `Edge ${edge[1]}`;
  else if (opera) browser = `Opera ${opera[1]}`;
  else if (samsung) browser = `Samsung Internet ${samsung[1]}`;
  else if (firefox) browser = `Firefox ${firefox[1]}`;
  else if (chrome) browser = `Chrome ${chrome[1]}`;
  else if (safari) browser = `Safari ${safari[1]}`;

  return { deviceType: type, model: model.slice(0, 80), os: os.slice(0, 40), browser: browser.slice(0, 40) };
}

export async function detectDevice(): Promise<DeviceInfo> {
  const nav = navigator as Navigator & { userAgentData?: UaData };
  let hints: { model?: string; platform?: string; platformVersion?: string; mobile?: boolean } = {};
  try {
    const data = nav.userAgentData;
    if (data?.getHighEntropyValues) {
      const v = await data.getHighEntropyValues(['model', 'platform', 'platformVersion']);
      hints = { model: v.model, platform: v.platform, platformVersion: v.platformVersion, mobile: data.mobile };
    } else if (data) {
      hints = { platform: data.platform, mobile: data.mobile };
    }
  } catch { /* UA fallback below */ }
  return {
    deviceId: deviceId(),
    ...parseDevice(navigator.userAgent, hints, navigator.maxTouchPoints || 0,
      Math.min(screen.width || 0, screen.height || 0) || screen.width || 0),
  };
}
