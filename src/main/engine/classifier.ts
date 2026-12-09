import type { Department, DeviceKind, DiscoveredDevice } from '../../shared/types';

export interface DeviceClassification {
  kind: DeviceKind;
  department: Department;
  displayName: string;
  brand: string | null;
}

const RX = {
  consoleName:
    /grand ?ma|\bma3(?: ?on ?pc)?\b|\bma2(?: ?on ?pc)?\b|onpc|dot2|titan|avolites|chamsys|magicq ?(?:pc)?|hog ?\d*|eos|\bion\b|onyx|obsidian|quartz|tiger|arena|sapphire|diamond|vista|emerald/i,
  laptopConsole:
    /onpc|on pc|titan (mobile|go|pc)|magicq ?pc|hog ?pc|nomad|onyx ?pc|pc suite|mobile|laptop/i,
  media:
    /resolume|arena|avenue|madmapper|touch ?designer|millumin|disguise|\bd3\b|watchout|pixera|qlab|hippotizer|catalyst|mbox|ventuz|notch|propresenter|playbackpro|\bndi\b/i,
  led: /\bled\b|\bnovastar\b|\bbrompton\b|\bcolorlight\b|\blinsn\b|\btessera\b|\bvx4\b|\bmctrl\b|\bkinet\b/i,
  switchVendor:
    /d-?link|netgear|cisco|tp-?link|ubiquiti|luminex|mikrotik|aruba|juniper|zyxel|allied telesis|hewlett packard enterprise|h3c|extreme/i,
  laptopVendor:
    /apple|dell|lenovo|hewlett|hp inc|asustek|asus|acer|microsoft|intel corporate|realtek|liteon|azurewave|micro-star|gigabyte|anker|belkin|plugable/i,
  consoleVendor:
    /ma lighting|avolites|chamsys|high end|electronic theatre|etc |obsidian|zero 88|robert juliat|jands|compulite|strand/i,
  nodeVendor:
    /enttec|dmxking|swisson|pathway|elation|showtec|chauvet|artistic licence|luminex|lumen radio|lumenradio|wireless solution|city theatrical|sirs-e|e:cue|ecue|madrix/i,
  audioVendor:
    /yamaha|allen ?& ?heath|digico|soundcraft|midas|behringer|music tribe|avid|shure|sennheiser|focusrite|rme|motu|presonus|antelope|klang|lawo|studer|calrec|wheatstone|solid state logic|\bssl\b|directout|ferrofish/i,
  ampVendor:
    /powersoft|lab\.?gruppen|crown|d&b|d ?& ?b audiotechnik|l-acoustics|crest|qsc|dynacord|meyer|outline|nexo|k-array/i,
  projectorVendor:
    /epson|panasonic|christie|barco|nec display|optoma|benq|vivitek|sharp nec|digital projection|sony/i,
  phone: /iphone|ipad|android|pixel|galaxy/i,
  router: /router|gateway|fritz|edgerouter|unifi/i,
};

function shortVendor(v: string | null | undefined): string | null {
  if (!v) return null;
  return (
    v
      .replace(
        /,?\s*\b(?:Corporation|Corp|Inc|Co|Ltd|LLC|GmbH|AG|SAS|BV|Limited|Technologies|Technology|Electronics|Systems|S\.A)(?:\.(?!\w)|\b)/gi,
        '',
      )
      .replace(/\s+/g, ' ')
      .trim() || v
  );
}

export function classifyDevice(
  d: Pick<
    DiscoveredDevice,
    | 'ip'
    | 'isSelf'
    | 'label'
    | 'vendor'
    | 'hostName'
    | 'artnet'
    | 'dante'
    | 'sacnName'
    | 'ndi'
    | 'qlab'
    | 'networkMidi'
    | 'citp'
    | 'psnName'
    | 'snmpName'
    | 'snmpDescr'
    | 'seenBy'
  >,
): DeviceClassification {
  const artName = (d.artnet && (d.artnet.longName || d.artnet.shortName)) || '';
  const danteName = d.dante?.name || '';
  const allText = [
    artName,
    danteName,
    d.dante?.model,
    d.dante?.manufacturer,
    d.sacnName,
    d.hostName,
    d.vendor,
    d.snmpName,
    d.snmpDescr,
    d.citp?.name,
    d.psnName,
  ]
    .filter(Boolean)
    .join(' ');

  const brand = shortVendor(d.dante?.manufacturer || d.vendor);

  if (d.isSelf) {
    return {
      kind: 'laptop',
      department: 'network',
      displayName: d.label || 'This Computer',
      brand: shortVendor(d.vendor),
    };
  }

  // Network switches & routers (explicit switch models first; generic switch/gateway only when
  // not already identifying as lighting DMX/Art-Net/sACN/Dante/QLab/NDI hardware)
  const explicitSwitchModel =
    /\b(gigacore|m4250|cbs350|dgs-\w+|tl-sg\w*)\b/i.test(allText) ||
    /tp-link easy smart http monitor/i.test(d.snmpDescr || '');
  const looksNonSwitchMediaOrLighting = Boolean(
    d.artnet ||
      d.seenBy.sacn ||
      d.seenBy.kinet ||
      d.dante ||
      d.seenBy.ptp ||
      d.seenBy.sap ||
      d.seenBy.ravenna ||
      d.qlab ||
      (d.ndi && d.ndi.length > 0) ||
      RX.ampVendor.test(allText) ||
      RX.projectorVendor.test(allText),
  );
  if (
    explicitSwitchModel ||
    (!looksNonSwitchMediaOrLighting &&
      (d.seenBy.snmp ||
        RX.switchVendor.test(d.vendor || '') ||
        /\bswitch\b/i.test(allText) ||
        RX.router.test(allText)))
  ) {
    return {
      kind: 'switch',
      department: 'network',
      displayName: d.label || d.snmpName || d.hostName || brand || d.ip,
      brand,
    };
  }

  // Video / Media (check explicit media apps before lighting consoles so Resolume Arena -> media)
  if (
    d.artnet?.style === 'media' ||
    d.qlab ||
    (d.ndi && d.ndi.length > 0) ||
    /resolume|avenue|madmapper|touch ?designer|millumin|disguise|\bd3\b|watchout|pixera|hippotizer|catalyst|mbox|ventuz|notch|propresenter|playbackpro/i.test(
      allText,
    )
  ) {
    return {
      kind: 'media',
      department: 'video',
      displayName: d.label || d.qlab || d.ndi?.[0] || d.artnet?.shortName || d.hostName || brand || d.ip,
      brand,
    };
  }

  // Lighting
  if (
    d.artnet?.style === 'console' ||
    RX.consoleName.test([artName, d.sacnName, d.hostName].filter(Boolean).join(' ')) ||
    RX.consoleVendor.test(d.vendor || '')
  ) {
    const onLaptop = RX.laptopConsole.test(allText) || RX.laptopVendor.test(d.vendor || '');
    return {
      kind: onLaptop ? 'consoleLaptop' : 'console',
      department: 'lighting',
      displayName: d.label || d.artnet?.shortName || d.sacnName || d.hostName || brand || d.ip,
      brand,
    };
  }

  if (RX.media.test(allText)) {
    return {
      kind: 'media',
      department: 'video',
      displayName: d.label || d.artnet?.shortName || d.hostName || brand || d.ip,
      brand,
    };
  }

  if (d.seenBy.kinet || RX.led.test(allText)) {
    return {
      kind: 'led',
      department: 'video',
      displayName: d.label || d.artnet?.shortName || d.hostName || brand || d.ip,
      brand,
    };
  }

  if (d.seenBy.psn) {
    return {
      kind: 'device',
      department: 'video',
      displayName: d.label || d.psnName || d.hostName || brand || d.ip,
      brand,
    };
  }

  if (d.artnet || d.seenBy.sacn || RX.nodeVendor.test(d.vendor || '')) {
    return {
      kind: 'node',
      department: 'lighting',
      displayName: d.label || d.artnet?.shortName || d.sacnName || d.hostName || brand || d.ip,
      brand,
    };
  }

  // Sound
  if (
    d.dante ||
    d.seenBy.ptp ||
    d.seenBy.sap ||
    d.seenBy.ravenna ||
    RX.audioVendor.test(allText) ||
    RX.ampVendor.test(allText)
  ) {
    const isAmp = RX.ampVendor.test(allText);
    const isConsole = /console|desk|cl\d|ql\d|rivage|pm\d|sq-?\d|dlive|avant|quantum|sd\d|x32|m32|wing|vi\d/i.test(
      allText,
    );
    return {
      kind: isAmp ? 'amp' : isConsole ? 'audioConsole' : 'stagebox',
      department: 'sound',
      displayName: d.label || danteName || d.hostName || brand || d.ip,
      brand,
    };
  }

  // Projectors / Video
  if (RX.projectorVendor.test(allText)) {
    return {
      kind: 'projector',
      department: 'video',
      displayName: d.label || d.hostName || brand || d.ip,
      brand,
    };
  }

  // Show control / Timecode / MIDI / OSC
  if (d.seenBy.netMidi || d.seenBy.artTc || d.seenBy.osc || d.seenBy.oscService) {
    return {
      kind: d.seenBy.netMidi ? 'midi' : d.seenBy.artTc ? 'iface' : 'laptop',
      department: 'timecode',
      displayName: d.label || d.networkMidi || d.hostName || brand || d.ip,
      brand,
    };
  }

  if (RX.phone.test(allText)) {
    return {
      kind: 'device',
      department: 'network',
      displayName: d.label || d.hostName || 'Phone / Tablet',
      brand,
    };
  }

  if (RX.laptopVendor.test(d.vendor || '')) {
    return {
      kind: 'laptop',
      department: 'network',
      displayName: d.label || d.hostName || brand || d.ip,
      brand,
    };
  }

  return {
    kind: 'device',
    department: 'network',
    displayName: d.label || d.hostName || brand || d.ip,
    brand,
  };
}

/**
 * Unified check for whether a device is a lighting console or onPC lighting host.
 * Checks classified kind, Art-Net style, vendor OUI, and manual device labels/hostnames.
 */
export function isLightingConsoleDevice(
  d: Pick<
    DiscoveredDevice,
    | 'isSelf'
    | 'label'
    | 'vendor'
    | 'hostName'
    | 'artnet'
    | 'dante'
    | 'sacnName'
    | 'ndi'
    | 'qlab'
    | 'networkMidi'
    | 'citp'
    | 'psnName'
    | 'snmpName'
    | 'snmpDescr'
    | 'seenBy'
    | 'ip'
  > & { kind?: DeviceKind },
): boolean {
  if (d.isSelf) return false;
  if (d.kind === 'console' || d.kind === 'consoleLaptop' || d.artnet?.style === 'console') {
    return true;
  }
  const cls = classifyDevice(d);
  if (cls.kind === 'console' || cls.kind === 'consoleLaptop') return true;
  if (d.label && !d.dante && !d.qlab && !(d.ndi && d.ndi.length > 0)) {
    return RX.consoleName.test(d.label);
  }
  return false;
}
