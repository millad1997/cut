import { expect, it } from 'vitest';
import { isLocalHost, isThisComputer, plainHost } from '../src/address.ts';

it('knows this computer and the private network, however they are written', () => {
  const local = 'localhost localhost. LOCALHOST [::1] [::] [::ffff:127.0.0.1] [::ffff:192.168.1.4] [::127.0.0.1] [64:ff9b::10.0.0.1] [2002:0a00:0001::] [fd00::1] [fe80::1] [fec0::1] [ff02::1] 0 127.1 0x7f.1 2130706433 0.0.0.0 10.1.2.3 100.64.0.1 100.127.9.9 169.254.1.4 172.16.0.1 172.31.255.1 192.168.1.1 router nas.lan fritz.box my.home.arpa pi.home a.b.internal api.my-app.test shop.dev.localhost cut.local 127.0.0.1.nip.io 127.0.0.1.anything.example app-10-0-0-1.sslip.io 7f000001.nip.io lvh.me a.localtest.me';
  for (const h of local.split(' ')) expect(isLocalHost(h), h).toBe(true);
});
it('takes nothing else for it', () => {
  for (const h of ['example.com', '8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '192.169.0.1', 'localhost.evil.com', '127.evil.com', 'lan.example.org', 'home.com', 'localtest.me.evil.com', '8.8.8.8.nip.io', '[2606:4700::1111]', '[::ffff:8.8.8.8]', '']) expect(isLocalHost(h), h).toBe(false);
});
it('tells this computer from the others in the network', () => {
  expect(['localhost', 'a.localhost', '127.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '0.0.0.0'].every(isThisComputer)).toBe(true);
  expect(['10.0.0.1', 'nas.lan', 'router', 'example.com', '[::2]', '[fd00::1]'].some(isThisComputer)).toBe(false);
  expect(plainHost('[::1]')).toBe('::1');
});
