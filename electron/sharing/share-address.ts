import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import ipaddr from 'ipaddr.js';
import { isVpnIfaceName } from '../../shared/vpn-bind';

export function publicShareAddress(address: unknown): address is string {
  if (typeof address !== 'string' || !isIP(address) || address.includes('%')) return false;
  const ip = ipaddr.parse(address);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || /^[23]/.test(ip.toString()));
}

export function directInterfaces(interfaces = networkInterfaces()) {
  return Object.entries(interfaces)
    .filter(([name]) => !isVpnIfaceName(name) && !/hamachi|tailscale|zerotier|vmnet|vEthernet|veth|docker|virtualbox/i.test(name))
    .flatMap(([, items]) => items ?? []).filter(n => !n.internal);
}

export function lanShareInterfaces() {
  return directInterfaces().filter(n => n.family === 'IPv4' && n.cidr && ipaddr.parse(n.address).range() === 'private');
}
