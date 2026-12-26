/** What a browser needs from the surroundings it starts in. API keys and everything else stay behind. */
const NEEDED = /^(path|home|user|logname|shell|tmpdir|tmp|temp|tz|lang|language|lc_\w+|display|wayland_display|xauthority|xdg_\w+|dbus_session_bus_address|fontconfig_\w+|ld_library_path|dyld_\w+|(http|https|no|all)_proxy)$/i;

/** Start options for every browser CUT opens: Chromium's own sandbox on, which Playwright leaves off unless asked, and none of the user's keys. */
export function browserOptions(env: NodeJS.ProcessEnv = process.env, root = process.platform === 'linux' && process.getuid?.() === 0): { chromiumSandbox: boolean; env: NodeJS.ProcessEnv } {
  // Chromium refuses to start its sandbox for Linux's root user, which is what containers run as.
  return { chromiumSandbox: !root, env: Object.fromEntries(Object.entries(env).filter(([k]) => NEEDED.test(k))) };
}
