import base from "/home/claude/Based/apps/web/playwright.config.ts";
export default { ...base, testDir: "/home/claude/Based/apps/web/e2e", projects: [{ name: "chromium", use: { ...(base.projects![0]!.use), launchOptions: { executablePath: "/opt/pw-browsers/chromium" } } }] };
