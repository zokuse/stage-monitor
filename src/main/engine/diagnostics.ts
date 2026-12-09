import type {
  ArtNetFlow,
  ArtTimecodeInfo,
  CategorySummary,
  DiagnosticCategoryId,
  DiagnosticFinding,
  DiagnosticSeverity,
  DiscoveredDevice,
  NetworkInterfaceInfo,
  OscFlow,
  PortCheckResult,
  PtpClockInfo,
  SacnFlow,
  ScanMeta,
  SwitchState,
  TimecodeSnapshot,
} from '../../shared/types';
import { isLightingConsoleDevice } from './classifier';

export interface DiagnosticsInput {
  iface: NetworkInterfaceInfo | null;
  adapterOffline?: boolean;
  allInterfaces: NetworkInterfaceInfo[];
  devices: DiscoveredDevice[];
  portChecks: PortCheckResult[];
  scan: ScanMeta | null;
  artnetFlows?: ArtNetFlow[];
  sacnFlows?: SacnFlow[];
  oscFlows?: OscFlow[];
  ptpClocks?: PtpClockInfo[];
  artTimecode?: ArtTimecodeInfo[];
  switches?: SwitchState[];
  timecode?: TimecodeSnapshot;
  liveMode?: boolean;
}

export interface DiagnosticsOutput {
  overallSeverity: DiagnosticSeverity;
  categories: CategorySummary[];
  findings: DiagnosticFinding[];
}

const SEVERITY_RANK: Record<DiagnosticSeverity, number> = {
  ok: 0,
  info: 1,
  warn: 2,
  problem: 3,
};

function maxSeverity(a: DiagnosticSeverity, b: DiagnosticSeverity): DiagnosticSeverity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

export function evaluateDiagnostics(input: DiagnosticsInput): DiagnosticsOutput {
  const findings: DiagnosticFinding[] = [];
  const {
    iface,
    adapterOffline = false,
    allInterfaces,
    devices,
    portChecks,
    scan,
    artnetFlows = [],
    sacnFlows = [],
    oscFlows = [],
    ptpClocks = [],
    artTimecode = [],
    switches = [],
    timecode,
    liveMode = false,
  } = input;

  const deviceName = (ip: string): string => {
    const dev = devices.find((d) => d.ip === ip);
    return dev?.displayName || dev?.label || ip;
  };

  // 1. Adapter & Local Ports
  if (!iface) {
    findings.push({
      id: 'adapter-missing',
      category: 'adapter',
      severity: 'problem',
      title: 'No active network adapter selected',
      summary: 'This computer does not have a usable IPv4 network interface selected for the show network.',
      why: 'Show lighting, audio, and control traffic cannot leave or reach this machine without an active IPv4 link.',
      remediation: [
        'Plug an Ethernet cable or USB-C/Thunderbolt network dongle into the show switch.',
        'Confirm the link LED on the adapter and switch port lights up.',
        'Click Refresh Adapters and choose the wired interface.',
      ],
    });
  } else {
    if (adapterOffline) {
      findings.push({
        id: 'adapter-disconnected',
        category: 'adapter',
        severity: 'problem',
        title: `Show network cable disconnected (${iface.label})`,
        summary: `Adapter "${iface.label}" (${iface.address}) lost its network link.`,
        why: 'When Ethernet is unplugged or the adapter drops link, show lighting, audio, and discovery traffic cannot reach or leave this machine.',
        remediation: [
          'Check the Ethernet / EtherCON cable and USB-C LAN dongle seating on this laptop.',
          'Confirm the link LED on the switch port lights up.',
        ],
        affectedIps: [iface.address],
      });
    }

    if (iface.isLinkLocal) {
      findings.push({
        id: 'adapter-link-local',
        category: 'adapter',
        severity: 'problem',
        title: `Self-assigned link-local IP (${iface.address})`,
        summary: `Adapter "${iface.label}" fell back to 169.254.x.x because no DHCP server replied and no static IP was configured.`,
        why: 'If your show network uses static IPs (such as 10.x.x.x, 2.x.x.x, or 192.168.x.x), devices on that subnet will not communicate reliably with 169.254.x.x.',
        remediation: [
          'Assign a static IPv4 address and subnet mask matching your show network.',
          'Or verify the router / DHCP server on the show network is powered and patched.',
        ],
        affectedIps: [iface.address],
      });
    }

    if (iface.isWifi) {
      findings.push({
        id: 'adapter-wifi',
        category: 'adapter',
        severity: 'warn',
        title: `Running on Wi-Fi (${iface.label})`,
        summary: `The selected interface "${iface.label}" appears to be wireless.`,
        why: 'Wireless links add jitter, drop multicast/broadcast packets (Art-Net, sACN, mDNS, PTP), and can disconnect during crowded audience RF environments.',
        remediation: [
          'Use a wired Ethernet connection to the show switch whenever possible.',
          'Disable Wi-Fi during the show if a wired Ethernet port is already connected.',
        ],
        affectedIps: [iface.address],
      });
    }

    if (iface.isVirtual) {
      findings.push({
        id: 'adapter-virtual',
        category: 'adapter',
        severity: 'warn',
        title: `Selected adapter looks virtual (${iface.label})`,
        summary: `"${iface.label}" matches a virtual/VPN adapter name rather than physical hardware.`,
        why: 'Virtual adapters (Hyper-V, Docker, VPN, VMware) will not see physical stage equipment on the venue switch.',
        remediation: ['Select your physical Ethernet or USB-LAN adapter from the Setup screen.'],
        affectedIps: [iface.address],
      });
    }

    const otherPhysical = allInterfaces.filter(
      (candidate) =>
        candidate.name !== iface.name && !candidate.isVirtual && !candidate.isLinkLocal,
    );
    if (otherPhysical.length > 0) {
      const list = otherPhysical.map((o) => `${o.label} (${o.address})`).join(', ');
      findings.push({
        id: 'adapter-multi-homed',
        category: 'adapter',
        severity: 'warn',
        title: 'Multiple active network connections detected',
        summary: `This machine also has active IPv4 links: ${list}.`,
        why: 'When two adapters are active (for example wired Ethernet + Wi-Fi), OS routing or multicast/broadcast traffic can exit the wrong interface.',
        remediation: [
          'Turn off Wi-Fi or unplug secondary networks that are not needed during the show.',
          'Ensure only the show network adapter has a default gateway if internet is not required.',
        ],
      });
    }

    if (scan?.broadcastBlocked) {
      findings.push({
        id: 'adapter-broadcast-blocked',
        category: 'adapter',
        severity: 'problem',
        title: 'OS firewall or permission blocking local UDP sockets',
        summary: `StageMonitor could not send/receive local UDP broadcasts on ${iface.address} (${scan.broadcastBlocked}).`,
        why: 'If the OS blocks UDP broadcast or local network access, Art-Net, mDNS, and show discovery protocols cannot operate.',
        remediation: [
          'Allow this application through Windows Defender Firewall / macOS Local Network privacy settings.',
          'Set the network profile to Private rather than Public.',
        ],
        affectedIps: [iface.address],
      });
    }
  }

  const busyPorts = portChecks.filter((p) => p.status === 'busy');
  if (busyPorts.length > 0) {
    findings.push({
      id: 'ports-busy',
      category: 'adapter',
      severity: 'warn',
      title: `${busyPorts.length} show-protocol UDP port${busyPorts.length === 1 ? ' is' : 's are'} busy`,
      summary: `Busy ports: ${busyPorts.map((p) => `${p.protocol} (${p.port})`).join(', ')}.`,
      why: 'Another program on this machine (such as lighting software, QLab, Dante Controller, or an OSC receiver) already holds an exclusive bind on these UDP ports.',
      remediation: [
        'If that is your intended show software running on this same computer, this is expected.',
        'Close conflicting background apps if StageMonitor or another tool fails to receive traffic.',
      ],
    });
  }

  const deniedPorts = portChecks.filter((p) => p.status === 'denied');
  if (deniedPorts.length > 0) {
    findings.push({
      id: 'ports-denied',
      category: 'adapter',
      severity: 'warn',
      title: `${deniedPorts.length} UDP port${deniedPorts.length === 1 ? '' : 's'} denied by OS permissions`,
      summary: `Permission denied binding: ${deniedPorts.map((p) => `${p.protocol} (${p.port})`).join(', ')}.`,
      why: 'Privileged ports below 1024 (such as PTP 319/320 on macOS/Linux) or firewall rules can block unprivileged listeners.',
      remediation: ['Check OS firewall rules or port permissions if local PTP monitoring is required.'],
    });
  }

  // 2. Devices, Subnets & IP/MAC Conflicts
  const ipConflicts = devices.filter((d) => d.macHistory.length > 1);
  for (const dev of ipConflicts) {
    findings.push({
      id: `conflict-ip-${dev.ip}`,
      category: 'devices',
      severity: 'problem',
      title: `Duplicate IP conflict at ${dev.ip}`,
      summary: `Multiple hardware MAC addresses answered for ${dev.ip}: ${dev.macHistory.join(' and ')}.`,
      why: 'Two devices sharing the same IPv4 address cause erratic packet loss, flickering DMX outputs, and dropped console sessions.',
      remediation: [
        `Locate the two devices responding as ${dev.ip} (check vendor OUI or unplug one cable at a time).`,
        'Reassign one device to an unused IP address on the show subnet.',
      ],
      affectedIps: [dev.ip],
    });
  }

  const macToIps = new Map<string, string[]>();
  for (const d of devices) {
    if (!d.mac || d.isRandomMac || !d.onPrimarySubnet) continue;
    const list = macToIps.get(d.mac) || [];
    list.push(d.ip);
    macToIps.set(d.mac, list);
  }
  for (const [mac, ips] of macToIps.entries()) {
    if (ips.length > 1) {
      findings.push({
        id: `conflict-mac-${mac}`,
        category: 'devices',
        severity: 'warn',
        title: `One MAC (${mac}) holds ${ips.length} IPs on the subnet`,
        summary: `Hardware address ${mac} responded for ${ips.join(', ')}.`,
        why: 'This usually indicates a multi-IP interface alias, a proxy-ARP router, or a misconfigured device answering for multiple addresses.',
        remediation: [`Verify whether ${ips.join(' / ')} are intentional secondary IPs on the same host.`],
        affectedIps: ips,
      });
    }
  }

  const offSubnetDevices = devices.filter((d) => !d.isSelf && !d.onAnyAdapterSubnet);
  if (offSubnetDevices.length > 0) {
    findings.push({
      id: 'devices-off-subnet',
      category: 'devices',
      severity: 'warn',
      title: `${offSubnetDevices.length} device${offSubnetDevices.length === 1 ? '' : 's'} outside adapter subnet`,
      summary: `Discovered ${offSubnetDevices.map((d) => `${deviceName(d.ip)} (${d.ip})`).slice(0, 5).join(', ')}${offSubnetDevices.length > 5 ? '…' : ''} outside your adapter's configured subnet.`,
      why: 'Devices on a different subnet cannot receive directed traffic without a router or matching subnet mask/secondary IP.',
      remediation: [
        'Verify whether those devices belong to another show VLAN or were left on factory default IPs (e.g. 2.x.x.x or 192.168.0.x).',
        'Adjust the device IP/subnet mask or add a matching secondary IP to your computer adapter.',
      ],
      affectedIps: offSubnetDevices.map((d) => d.ip),
    });
  }

  if (iface) {
    const maskMismatches = devices.filter(
      (d) => !d.isSelf && d.onPrimarySubnet && d.mask && d.mask !== iface.netmask,
    );
    if (maskMismatches.length > 0) {
      findings.push({
        id: 'devices-mask-mismatch',
        category: 'devices',
        severity: 'warn',
        title: `${maskMismatches.length} device${maskMismatches.length === 1 ? ' has' : 's have'} a different subnet mask`,
        summary: `${maskMismatches.map((d) => `${deviceName(d.ip)} (${d.mask})`).join(', ')} differ from this adapter (${iface.netmask}).`,
        why: 'Mismatched subnet masks cause asymmetric broadcast or unicast reachability across parts of the address range.',
        remediation: [`Align all show devices to ${iface.netmask}.`],
        affectedIps: maskMismatches.map((d) => d.ip),
      });
    }
  }

  const offlineDevices = adapterOffline ? [] : devices.filter((d) => !d.isSelf && (!d.online || d.danteOffline));
  for (const d of offlineDevices) {
    findings.push({
      id: `device-offline-${d.ip}`,
      category: 'devices',
      severity: 'problem',
      title: `Device stopped answering: ${d.displayName || d.ip}`,
      summary: `${d.displayName || d.ip} (${d.ip}) went offline after previously responding.`,
      why: 'A device that was present on the show network is no longer responding to discovery or health probes.',
      remediation: [
        `Check power and Ethernet link LEDs on ${d.displayName || d.ip}.`,
        'Inspect upstream switch ports, PoE budget, and trunk cables.',
      ],
      affectedIps: [d.ip],
    });
  }

  const randomMacDevices = devices.filter((d) => !d.isSelf && d.isRandomMac);
  if (randomMacDevices.length > 0) {
    findings.push({
      id: 'devices-random-mac',
      category: 'devices',
      severity: 'info',
      title: `${randomMacDevices.length} device${randomMacDevices.length === 1 ? '' : 's'} using a randomized/private MAC`,
      summary: `${randomMacDevices.map((d) => d.ip).slice(0, 5).join(', ')} use locally administered MAC addresses.`,
      why: 'Phones, tablets, and modern laptops rotate private MAC addresses on Wi-Fi networks, which prevents IEEE vendor lookup.',
      remediation: ['Disable "Private Wi-Fi Address" on show-control tablets/phones if you rely on DHCP reservations.'],
      affectedIps: randomMacDevices.map((d) => d.ip),
    });
  }

  if (scan?.partialSubnet && iface) {
    findings.push({
      id: 'devices-partial-sweep',
      category: 'devices',
      severity: 'info',
      title: `Large subnet (/${iface.prefix}) — swept local /24 window`,
      summary: `Your adapter uses a /${iface.prefix} mask. StageMonitor swept ${scan.scannedRanges.join(', ')} and read the full OS ARP cache.`,
      why: 'Sweeping an entire /8 or /16 via ping would take too long during show prep.',
      remediation: ['Pin critical out-of-/24 devices to the Watchlist by IP.'],
    });
  }

  // 3. Lighting (Art-Net & sACN)
  const artByUniverse = new Map<number, ArtNetFlow[]>();
  for (const flow of artnetFlows) {
    if (!flow.active) continue;
    const list = artByUniverse.get(flow.universe) || [];
    list.push(flow);
    artByUniverse.set(flow.universe, list);
  }
  for (const [uni, flows] of artByUniverse.entries()) {
    const distinctSenders = Array.from(new Set(flows.map((f) => f.src)));
    if (distinctSenders.length > 1) {
      findings.push({
        id: `lighting-artnet-dual-${uni}`,
        category: 'lighting',
        severity: 'problem',
        title: `Art-Net universe ${uni} has ${distinctSenders.length} senders`,
        summary: `${distinctSenders.map(deviceName).join(' and ')} are both transmitting Art-Net universe ${uni} at the same time.`,
        why: 'Two consoles or backups sending the same Art-Net universe without HTP/LTP merge coordination causes flickering lights.',
        remediation: [
          'Disable Art-Net output on the secondary/backup console or enable proper sACN priority failover.',
        ],
        affectedIps: distinctSenders,
      });
    }
  }

  const sacnByUniverse = new Map<number, SacnFlow[]>();
  for (const flow of sacnFlows) {
    if (!flow.active || flow.terminated) continue;
    const list = sacnByUniverse.get(flow.universe) || [];
    list.push(flow);
    sacnByUniverse.set(flow.universe, list);
  }
  for (const [uni, flows] of sacnByUniverse.entries()) {
    if (flows.length > 1) {
      const topPriority = Math.max(...flows.map((f) => f.priority));
      const topSources = flows.filter((f) => f.priority === topPriority);
      if (topSources.length > 1) {
        findings.push({
          id: `lighting-sacn-priority-${uni}`,
          category: 'lighting',
          severity: 'problem',
          title: `sACN universe ${uni}: ${topSources.length} sources at priority ${topPriority}`,
          summary: `${topSources.map((s) => `${s.name || deviceName(s.src)} (${s.src})`).join(' and ')} share the highest sACN priority.`,
          why: 'When two sACN senders share the exact same priority on one universe, receivers merge or fight over DMX levels unpredictably.',
          remediation: ['Set a higher sACN priority on the primary console (e.g. 120) and lower on backup (e.g. 80).'],
          affectedIps: topSources.map((s) => s.src),
        });
      }
    }
  }

  if (!adapterOffline) {
    for (const flow of artnetFlows.filter((f) => !f.active)) {
      findings.push({
        id: `lighting-artnet-stopped-${flow.src}-${flow.universe}`,
        category: 'lighting',
        severity: liveMode ? 'problem' : 'warn',
        title: `Art-Net universe ${flow.universe} from ${deviceName(flow.src)} stopped`,
        summary: `No ArtDMX packets received for universe ${flow.universe} from ${flow.src} in the last 3 seconds.`,
        why: 'A lighting universe that was actively transmitting has gone silent.',
        remediation: ['Verify the console or media server is still outputting DMX on this universe.'],
        affectedIps: [flow.src],
      });
    }

    for (const flow of sacnFlows.filter((f) => !f.active && !f.terminated)) {
      findings.push({
        id: `lighting-sacn-stopped-${flow.cid}-${flow.universe}`,
        category: 'lighting',
        severity: liveMode ? 'problem' : 'warn',
        title: `sACN universe ${flow.universe} from ${flow.name || deviceName(flow.src)} stopped`,
        summary: `No E1.31 packets received for universe ${flow.universe} in the last 3 seconds.`,
        why: 'An active sACN universe stopped transmitting.',
        remediation: ['Verify sACN output on the console and IGMP multicast forwarding on the switch.'],
        affectedIps: [flow.src],
      });
    }
  }

  for (const dev of devices) {
    if (!dev.artnet) continue;
    let outIdx = 0;
    for (const p of dev.artnet.ports) {
      if (p.canOutput) outIdx++;
      const portLabel = p.canOutput ? outIdx : p.port + 1;
      if (p.merging && !adapterOffline && dev.online) {
        findings.push({
          id: `lighting-merging-${dev.ip}-${p.bindIndex}-${p.port}`,
          category: 'lighting',
          severity: 'warn',
          title: `${dev.artnet.shortName || dev.ip} is merging universe ${p.outUniverse}`,
          summary: `Art-Net node ${dev.ip} port ${portLabel} reports active HTP/LTP merging.`,
          why: 'Unexpected merging usually means two consoles are transmitting to the same node port simultaneously.',
          remediation: ['Confirm whether dual-source merging is intentional for this fixture universe.'],
          affectedIps: [dev.ip],
        });
      }
      if (p.canOutput && p.outputDropped && !adapterOffline && dev.online) {
        findings.push({
          id: `lighting-port-drop-${dev.ip}-${p.bindIndex}-${p.port}`,
          category: 'lighting',
          severity: liveMode ? 'problem' : 'warn',
          title: `${dev.artnet.shortName || dev.ip} Port ${portLabel} (U${p.outUniverse}) stopped outputting DMX`,
          summary: `ArtPollReply from ${dev.ip} reports Port ${portLabel} transitioned from Active to Idle.`,
          why: 'The DMX output on this node port dropped while the node remained reachable (universe disabled on console, session lost, or Art-Net routing changed).',
          remediation: [
            `Check universe ${p.outUniverse} output routing on the lighting console.`,
            'Confirm the console is still in session and transmitting to this node.',
          ],
          affectedIps: [dev.ip],
        });
      }
    }
  }

  // Console DMX output watchdog: PC still responds to ping, but all previously active DMX universes stopped
  if (!adapterOffline) {
    for (const dev of devices) {
      if (dev.isSelf || !dev.online || dev.missedProbes > 0) continue;
      if (!isLightingConsoleDevice(dev)) continue;
      const artList = artnetFlows.filter((f) => f.src === dev.ip);
      const sacnList = sacnFlows.filter((f) => f.src === dev.ip && !f.terminated);
      const totalFlows = artList.length + sacnList.length;
      const activeFlows = artList.filter((f) => f.active).length + sacnList.filter((f) => f.active).length;
      if (totalFlows > 0 && activeFlows === 0) {
        findings.push({
          id: `console-output-stopped-${dev.ip}`,
          category: 'lighting',
          severity: liveMode ? 'problem' : 'warn',
          title: `${dev.displayName} stopped all DMX output (PC still online)`,
          summary: `${dev.ip} is still reachable on the network, but all ${totalFlows} previously active DMX universe(s) stopped transmitting.`,
          why: 'When a console PC stays online while DMX packets stop, the lighting application (such as grandMA2 onPC) may have crashed, frozen, left its session, or turned off Art-Net/sACN output.',
          remediation: [
            'Check the lighting console application / session state on this host.',
            'Verify Network Protocols (Art-Net / sACN output enabled) and Windows Firewall.',
          ],
          affectedIps: [dev.ip],
        });
      }
    }

    // Smart Unicast Art-Net vs Port Mirroring check
    // Keep recently seen local Art-Net universes inside a 5.5s grace window so stopping Broadcast Art-Net
    // does not falsely fire "Unicast Art-Net active" alongside "Art-Net stopped" before node ArtPollReply clears.
    const receivedArtUniverses = new Set(
      artnetFlows.filter((f) => f.active || f.age < 5500).map((f) => f.universe),
    );
    const unicastNodes: Array<{ ip: string; universes: number[] }> = [];
    for (const dev of devices) {
      if (!dev.online || !dev.artnet) continue;
      const activeOut = dev.artnet.ports
        .filter((p) => p.canOutput && p.outputActive && !p.outputSacn)
        .map((p) => p.outUniverse)
        .filter((u) => !receivedArtUniverses.has(u));
      if (activeOut.length > 0) {
        unicastNodes.push({ ip: dev.ip, universes: Array.from(new Set(activeOut)) });
      }
    }
    if (unicastNodes.length > 0) {
      const unis = Array.from(new Set(unicastNodes.flatMap((n) => n.universes)))
        .sort((a, b) => a - b)
        .slice(0, 8)
        .map((u) => `U${u}`)
        .join(', ');
      findings.push({
        id: 'lighting-artnet-unicast-detected',
        category: 'lighting',
        severity: 'info',
        title: `Unicast Art-Net active on ${unicastNodes.length} node(s) (not mirrored to this PC)`,
        summary: `Node output port(s) report active DMX (${unis}), while this laptop receives no matching ArtDMX frames.`,
        why: 'Unicast Art-Net is switched directly from console to node; passive monitors on another switch port only see ArtDMX frames when using Broadcast or switch Port Mirroring.',
        remediation: [
          'Per-port Active, Merge, and Drop telemetry via ArtPollReply still monitors normally without mirroring.',
          'Enable Port Mirroring on your switch (e.g. TL-SG105E) toward this laptop if you also want live 512ch DMX Viewer waveforms.',
        ],
        affectedIps: unicastNodes.map((n) => n.ip),
      });
    }
  }

  // 4. Sound (Dante / AES67 / PTP)
  const danteDevices = devices.filter((d) => Boolean(d.dante));
  const v1Clocks = ptpClocks.filter((c) => c.version === 1 && !c.stopped);
  const v2Clocks = ptpClocks.filter((c) => c.version === 2 && !c.stopped);

  const v1ByDomain = new Map<string, PtpClockInfo[]>();
  for (const c of v1Clocks) {
    const arr = v1ByDomain.get(c.domain) || [];
    arr.push(c);
    v1ByDomain.set(c.domain, arr);
  }
  for (const [domain, clocks] of v1ByDomain.entries()) {
    if (clocks.length > 1) {
      findings.push({
        id: `sound-ptp1-multi-${domain}`,
        category: 'sound',
        severity: 'problem',
        title: `${clocks.length} Dante (PTPv1) clock leaders in domain ${domain}`,
        summary: `${clocks.map((c) => deviceName(c.src)).join(', ')} are all transmitting PTPv1 Sync.`,
        why: 'Multiple active Dante clock leaders indicate multicast PTP isolation failure or misconfigured switches, causing audio clicks or dropouts.',
        remediation: [
          'Check Dante Controller Clock Status and ensure IGMP/multicast filtering is not blocking 224.0.1.129 between switches.',
        ],
        affectedIps: clocks.map((c) => c.src),
      });
    }
  }

  const v2ByDomain = new Map<string, PtpClockInfo[]>();
  for (const c of v2Clocks) {
    const arr = v2ByDomain.get(c.domain) || [];
    arr.push(c);
    v2ByDomain.set(c.domain, arr);
  }
  for (const [domain, clocks] of v2ByDomain.entries()) {
    if (clocks.length > 1) {
      findings.push({
        id: `sound-ptp2-multi-${domain}`,
        category: 'sound',
        severity: 'warn',
        title: `${clocks.length} PTPv2 (AES67) clock leaders in domain ${domain}`,
        summary: `${clocks.map((c) => deviceName(c.src)).join(', ')} are announcing PTPv2 in domain ${domain}.`,
        why: 'Multiple PTPv2 grandmasters on the same domain can cause clock election churn.',
        remediation: ['Verify PTPv2 priority1/priority2 settings on AES67 devices.'],
        affectedIps: clocks.map((c) => c.src),
      });
    }
  }

  const ptpPortListening = portChecks.some(
    (p) => (p.port === 319 || p.port === 320) && p.status === 'free',
  );
  if (
    !adapterOffline &&
    ptpPortListening &&
    danteDevices.some((d) => !d.danteOffline) &&
    ptpClocks.length === 0
  ) {
    findings.push({
      id: 'sound-no-ptp',
      category: 'sound',
      severity: 'warn',
      title: 'Dante devices found, but no PTP clock heard',
      summary: `Found ${danteDevices.length} Dante device(s), but no PTPv1/v2 multicast clock on UDP 319/320.`,
      why: 'Switch IGMP snooping or OS firewall may be preventing multicast 224.0.1.129 from reaching this laptop.',
      remediation: ['Verify IGMP querier settings on the audio switch and firewall permissions on UDP 319/320.'],
    });
  }

  if (!adapterOffline) {
    for (const stoppedClock of ptpClocks.filter((c) => c.stopped)) {
      findings.push({
        id: `sound-ptp-stopped-${stoppedClock.version}-${stoppedClock.domain}-${stoppedClock.src}`,
        category: 'sound',
        severity: liveMode ? 'problem' : 'warn',
        title: `PTPv${stoppedClock.version} clock from ${deviceName(stoppedClock.src)} stopped`,
        summary: `No PTP Sync/Announce packets received from ${stoppedClock.src} in the last 5 seconds.`,
        why: 'Audio clock leader loss can mute or glitch Dante/AES67 audio.',
        remediation: ['Inspect the clock leader device and its switch link immediately.'],
        affectedIps: [stoppedClock.src],
      });
    }
  }

  // 5. Timecode (MTC, LTC, Art-Net TC)
  const activeRates = new Set<string>();
  const mtcLive = (timecode?.mtc || []).filter((m) => m.running);
  for (const m of mtcLive) {
    if (m.fps) activeRates.add(String(m.fps));
    if (m.jumpsRecent > 0) {
      findings.push({
        id: `tc-mtc-jump-${m.name}`,
        category: 'timecode',
        severity: 'warn',
        title: `MTC from ${m.name} jumped`,
        summary: `MIDI timecode skipped ${m.jumpsRecent} time(s) recently (last: ${m.lastJump || 'unknown'}).`,
        why: 'Timecode jumps can cause lighting cues or video playback to miss triggers.',
        remediation: ['Check MIDI cable/USB interface stability and playback track continuity.'],
      });
    }
  }

  if (timecode?.ltc?.enabled) {
    const ltc = timecode.ltc;
    if (ltc.running && ltc.fps) {
      activeRates.add(String(ltc.fps));
    }
    if (ltc.level > 0.01 && !ltc.fpsLabel && ltc.listenSecs > 3) {
      findings.push({
        id: 'tc-ltc-unreadable',
        category: 'timecode',
        severity: 'warn',
        title: 'LTC audio present but cannot be decoded',
        summary: `Audio level detected on ${ltc.deviceLabel}, but no valid SMPTE LTC frames decoded.`,
        why: 'Signal may be clipped, distorted, too quiet, or non-timecode audio on the selected input channel.',
        remediation: ['Verify gain staging (aim for -10 dBFS to -3 dBFS) and confirm Channel 1 vs Channel 2.'],
      });
    } else if (ltc.level <= 0.01 && ltc.listenSecs > 3) {
      findings.push({
        id: 'tc-ltc-nosignal',
        category: 'timecode',
        severity: 'warn',
        title: `No audio signal on LTC input (${ltc.deviceLabel})`,
        summary: 'The selected LTC audio input is silent.',
        why: 'Audio interface gain may be down, playback stopped, or wrong channel selected.',
        remediation: ['Confirm LTC source is playing and patched into the selected input channel.'],
      });
    }
    if (ltc.jumpsRecent > 0) {
      findings.push({
        id: 'tc-ltc-jump',
        category: 'timecode',
        severity: 'warn',
        title: 'LTC timecode jumped',
        summary: `LTC skipped ${ltc.jumpsRecent} time(s) recently (last: ${ltc.lastJump || 'unknown'}).`,
        why: 'Frame drops or source scrubs can cause cue triggers to skip.',
        remediation: ['Check audio cable shielding and playback source stability.'],
      });
    }
  }

  for (const atc of artTimecode) {
    if (atc.age < 3000) {
      activeRates.add(atc.fps.replace(' drop', ''));
    }
  }

  if (activeRates.size > 1) {
    findings.push({
      id: 'tc-rate-mismatch',
      category: 'timecode',
      severity: 'warn',
      title: 'Timecode frame rates do not match',
      summary: `Multiple frame rates active simultaneously: ${Array.from(activeRates).join(', ')} fps.`,
      why: 'Mismatched frame rates between audio/video/lighting systems cause timecode drift across cues.',
      remediation: ['Set every timecode generator and receiver to the exact same frame rate.'],
    });
  }

  // 6. Show Control (OSC)
  for (const flow of oscFlows.filter((f) => !f.active)) {
    findings.push({
      id: `control-osc-stopped-${flow.src}-${flow.port}`,
      category: 'control',
      severity: 'info',
      title: `OSC from ${deviceName(flow.src)} (UDP ${flow.port}) idle`,
      summary: `No OSC packets received from ${flow.src} on port ${flow.port} in the last 3 seconds.`,
      why: 'OSC is typically bursty (only sent when cues trigger), so quiet OSC between cues is normal.',
      remediation: ['Send a test OSC message from the controller if continuous heartbeat is expected.'],
      affectedIps: [flow.src],
    });
  }

  // 7. Managed & HTTP-Polled Switches (SNMP + TP-Link Easy Smart)
  for (const sw of switches) {
    const isTpLink = sw.mode === 'tplink-http';
    if (!sw.ok) {
      if (!adapterOffline) {
        findings.push({
          id: `switch-unreachable-${sw.ip}`,
          category: 'switches',
          severity: 'warn',
          title: `${isTpLink ? 'TP-Link switch' : 'SNMP switch'} unreachable: ${sw.name || sw.ip}`,
          summary: sw.error || `Cannot poll ${sw.ip} over ${isTpLink ? 'TP-Link HTTP Web UI' : 'SNMP v2c'}.`,
          why: 'Switch port health, link speed, and error monitoring are unavailable for this switch.',
          remediation: isTpLink
            ? [
                'Verify the TP-Link Web UI username/password in Inspector and ensure http://' + sw.ip + '/ is reachable.',
                'If another browser tab is logged into the switch Web UI, close or log out of that tab.',
              ]
            : ['Verify SNMP v2c read community and management IP reachability.'],
          affectedIps: [sw.ip],
        });
      }
      continue;
    }

    for (const port of sw.ports) {
      if (!port.up && port.downSince) {
        findings.push({
          id: `switch-port-down-${sw.ip}-${port.n}`,
          category: 'switches',
          severity: 'problem',
          title: `${sw.name || sw.ip}: Port ${port.n} went down`,
          summary: `Link lost on ${port.name} (${sw.ip}).`,
          why: 'A connected Ethernet trunk or stage device dropped link.',
          remediation: ['Check EtherCON / RJ45 / SFP seating and device power.'],
          affectedIps: [sw.ip],
        });
      }
      if (port.up && port.prevSpeed && port.speed && port.speed < port.prevSpeed) {
        findings.push({
          id: `switch-port-speed-${sw.ip}-${port.n}`,
          category: 'switches',
          severity: 'warn',
          title: `${sw.name || sw.ip}: Port ${port.n} downgraded (${port.prevSpeed} → ${port.speed} Mb)`,
          summary: `Link speed on ${port.name} dropped below its previous negotiated rate.`,
          why: 'A 1000 Mb link dropping to 100 Mb usually signals a damaged twisted-pair cable or loose EtherCON termination.',
          remediation: ['Inspect or swap the Ethernet cable on this port.'],
          affectedIps: [sw.ip],
        });
      }
      if (port.errorsRising) {
        findings.push({
          id: `switch-port-errors-${sw.ip}-${port.n}`,
          category: 'switches',
          severity: 'warn',
          title: `${sw.name || sw.ip}: Port ${port.n} packet errors rising`,
          summary: `Input error counter is climbing on ${port.name} (${port.inErrors} total).`,
          why: 'Rising CRC/input errors point to a faulty cable, duplex mismatch, or noisy RF/EMI run.',
          remediation: ['Inspect cable shielding and replace suspect patch cords.'],
          affectedIps: [sw.ip],
        });
      }
    }
  }

  // Category summaries
  const activeArtUniCount = new Set(artnetFlows.filter((f) => f.active).map((f) => f.universe)).size;
  const activeSacnUniCount = new Set(sacnFlows.filter((f) => f.active).map((f) => f.universe)).size;
  const activeMtcCount = mtcLive.length;
  const ltcActive = Boolean(timecode?.ltc?.running);

  const categoryMeta: Array<{
    id: DiagnosticCategoryId;
    title: string;
    subtitle: string;
    okHeadline: string;
  }> = [
    {
      id: 'adapter',
      title: 'This Computer',
      subtitle: 'Adapter · Firewall · Show Ports',
      okHeadline: iface ? `${iface.label} (${iface.address}/${iface.prefix})` : 'Adapter ready',
    },
    {
      id: 'devices',
      title: 'Devices & Subnets',
      subtitle: 'ARP · Conflicts · Reachability',
      okHeadline: `${devices.filter((d) => !d.isSelf).length} peer device${devices.filter((d) => !d.isSelf).length === 1 ? '' : 's'} mapped`,
    },
    {
      id: 'lighting',
      title: 'Lighting',
      subtitle: 'Art-Net · sACN · KiNET',
      okHeadline:
        activeArtUniCount + activeSacnUniCount > 0
          ? `${activeArtUniCount} Art-Net · ${activeSacnUniCount} sACN universe(s)`
          : 'No active DMX traffic heard yet',
    },
    {
      id: 'sound',
      title: 'Sound',
      subtitle: 'Dante · AES67 · PTP · SAP',
      okHeadline:
        danteDevices.length > 0 || v1Clocks.length + v2Clocks.length > 0
          ? `${danteDevices.length} Dante · ${v1Clocks.length + v2Clocks.length} PTP clock(s)`
          : 'No Dante / AES67 heard yet',
    },
    {
      id: 'timecode',
      title: 'Timecode',
      subtitle: 'MTC · LTC · Art-Net TC',
      okHeadline:
        activeMtcCount > 0 || ltcActive || artTimecode.some((a) => a.age < 3000)
          ? 'Timecode running cleanly'
          : 'No timecode signal active',
    },
    {
      id: 'control',
      title: 'Show Control',
      subtitle: 'OSC · CITP · PSN',
      okHeadline:
        oscFlows.some((f) => f.active)
          ? `${oscFlows.filter((f) => f.active).length} active OSC flow(s)`
          : 'Listening for OSC / CITP / PSN',
    },
    {
      id: 'switches',
      title: 'Switches',
      subtitle: 'SNMP & Switch Port Health',
      okHeadline:
        switches.length > 0
          ? `${switches.filter((s) => s.ok).length}/${switches.length} switch(es) healthy`
          : 'No switches linked yet',
    },
  ];

  const categories: CategorySummary[] = categoryMeta.map((meta) => {
    const catFindings = findings.filter((f) => f.category === meta.id);
    let sev: DiagnosticSeverity = 'ok';
    for (const f of catFindings) {
      sev = maxSeverity(sev, f.severity);
    }
    const headline =
      catFindings.length > 0
        ? [...catFindings].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])[0].title
        : meta.okHeadline;
    return {
      id: meta.id,
      title: meta.title,
      subtitle: meta.subtitle,
      severity: sev,
      headline,
      findingCount: catFindings.length,
    };
  });

  let overallSeverity: DiagnosticSeverity = 'ok';
  for (const f of findings) {
    overallSeverity = maxSeverity(overallSeverity, f.severity);
  }
  if (overallSeverity === 'info') {
    overallSeverity = 'ok';
  }

  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  return {
    overallSeverity,
    categories,
    findings,
  };
}
