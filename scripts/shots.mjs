import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const baseUrl = (process.env.SHOTS_BASE_URL || 'http://localhost:5180').replace(
  /\/$/,
  '',
);
const email = process.env.SHOTS_EMAIL;
const password = process.env.SHOTS_PASSWORD;
const outputRoot = resolve(
  process.env.SHOTS_OUTPUT_DIR || 'docs/audit/screens',
);

if (!email || !password) {
  process.stderr.write(
    'Set SHOTS_EMAIL and SHOTS_PASSWORD to an Admin account before running npm run shots.\n',
  );
  process.exit(1);
}

const routes = [
  ['dashboard', 'Dashboard', '/'],
  ['calendar', 'Calendar', '/calendar'],
  ['client-management', 'Client Management', '/clients'],
  ['project-management', 'Project Management', '/projects'],
  ['service-management', 'Service Management', '/services'],
  ['task-management', 'Task Management', '/tasks'],
  ['work-tracker', 'Work Tracker', '/work'],
  ['approvals', 'Approvals', '/approvals'],
  ['files', 'Files & Deliverables', '/files'],
  ['documents', 'Documents', '/documents'],
  ['reports', 'Reports & Analytics', '/reports'],
  ['messages', 'Messages', '/messages'],
  ['meetings', 'Meetings', '/meetings'],
  ['requests', 'Requests & Support', '/requests'],
  ['team', 'Team Management', '/team'],
  ['settings', 'Settings', '/settings'],
  ['audit-history', 'Audit history', '/settings?tab=audit'],
];
const responsiveRoutes = new Set([
  'client-management',
  'project-management',
  'service-management',
  'task-management',
  'work-tracker',
]);
const responsiveWidths = [1440, 1024, 768, 390];

async function saveScreenshot(page, folder, filename) {
  const directory = join(outputRoot, folder);
  await mkdir(directory, { recursive: true });
  await page.screenshot({
    path: join(directory, filename),
    animations: 'disabled',
    caret: 'hide',
  });
}

async function captureClientManagement(page) {
  const widths = [1920, 1440, 1366, 1024, 768];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const suffix = `${width}.png`;

    await page.goto(`${baseUrl}/clients`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, `Client directory at ${width}px`);
    await saveScreenshot(page, 'client-management', `directory-${suffix}`);

    await page.goto(`${baseUrl}/clients?view=analytics`, {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForTimeout(300);
    if (
      await page
        .getByRole('heading', { name: 'Portfolio Analytics' })
        .isVisible()
        .catch(() => false)
    ) {
      await assertNoHorizontalOverflow(
        page,
        `Portfolio analytics at ${width}px`,
      );
      await saveScreenshot(
        page,
        'client-management',
        `portfolio-analytics-${suffix}`,
      );
    }

    await page.goto(`${baseUrl}/clients`, { waitUntil: 'domcontentloaded' });
    const newClient = page.getByRole('button', { name: /new client/i });
    if (await newClient.isVisible().catch(() => false)) {
      await newClient.click();
      await page.waitForTimeout(200);
      await assertNoHorizontalOverflow(page, `Client wizard at ${width}px`);
      await saveScreenshot(page, 'client-management', `wizard-${suffix}`);
      await page.keyboard.press('Escape');
    }

    const firstClient = page.locator('a[href^="/clients/"]').first();
    if (await firstClient.isVisible().catch(() => false)) {
      await firstClient.click();
      await page.waitForTimeout(300);
      await assertNoHorizontalOverflow(page, `Client profile at ${width}px`);
      await saveScreenshot(page, 'client-management', `client-360-${suffix}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function assertNoHorizontalOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  if (dimensions.content > dimensions.viewport + 2)
    throw new Error(
      `${label} has horizontal page overflow (${dimensions.content}px content in a ${dimensions.viewport}px viewport).`,
    );
}

async function captureResponsiveModule(page, folder, route) {
  for (const width of responsiveWidths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts?.ready);
    await page.waitForTimeout(200);
    await assertNoHorizontalOverflow(page, `${folder} at ${width}px`);
    await saveScreenshot(page, folder, `responsive-${width}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    page.setDefaultTimeout(15_000);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    if (
      await page
        .getByLabel('Email address')
        .isVisible()
        .catch(() => false)
    ) {
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password').fill(password);
      await page.getByRole('button', { name: 'Sign in' }).click();
    }
    if (
      await page
        .getByRole('heading', { name: 'Set a new password' })
        .isVisible()
        .catch(() => false)
    )
      throw new Error(
        'The account requires a password change. Complete that once, then rerun the screenshot command.',
      );
    await page
      .getByRole('heading', { name: 'Dashboard', exact: true })
      .waitFor({ state: 'visible', timeout: 15_000 });

    for (const [folder, title, route] of routes) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' });
      await page
        .getByRole('heading', { name: title, exact: false })
        .first()
        .waitFor({ state: 'visible', timeout: 8_000 })
        .catch(() => undefined);
      await page.evaluate(() => document.fonts?.ready);
      await page.waitForTimeout(250);
      await saveScreenshot(page, folder, 'screen.png');
      if (folder === 'client-management') await captureClientManagement(page);
      if (responsiveRoutes.has(folder))
        await captureResponsiveModule(page, folder, route);
      process.stdout.write(`Captured ${title}.\n`);
    }
    process.stdout.write(`Screenshots saved under ${outputRoot}.\n`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  process.stderr.write(`Screenshot capture failed: ${error.message}\n`);
  process.exitCode = 1;
});
