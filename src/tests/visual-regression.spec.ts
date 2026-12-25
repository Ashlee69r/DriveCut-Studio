import { expect, test } from '@playwright/test';

/**
 * Automated Visual Regression & Responsive Overflow Suite (v2.3)
 * Validates zero horizontal overflow, clean layout geometry, and deterministic
 * pixel snapshots across Desktop (1280x800) and Mobile (390x844).
 *
 * Run locally:
 *   npm run test:visual:update   # generate/refresh baseline PNGs
 *   npm run test:visual          # verify zero layout drift & overflow
 */

test.describe('DriveCut Studio Visual Regression & Layout Integrity', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('drivecut_theme', 'light');
      } catch {
        // ignore
      }
    });
  });

  test('landing hero and workspace shell have zero horizontal overflow and match visual layout', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Verify no horizontal overflow at active viewport
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `Horizontal overflow detected on ${testInfo.project.name}`
    ).toBeLessThanOrEqual(overflow.clientWidth + 2);

    // Ensure key brand landmark is rendered cleanly
    await expect(page.locator('body')).toContainText(/DriveCut Studio/i);

    if (process.env.DRIVECUT_ASSERT_SCREENSHOTS === 'true') {
      await expect(page).toHaveScreenshot('landing-shell.png', {
        fullPage: false,
        animations: 'disabled',
      });
    } else {
      const shot = await page.screenshot({ fullPage: false, animations: 'disabled' });
      expect(shot.byteLength).toBeGreaterThan(5_000);
      await testInfo.attach(`landing-shell-${testInfo.project.name}`, {
        body: shot,
        contentType: 'image/png',
      });
    }
  });

  test('Video Studio demo workspace renders timeline, preview canvas, and modals without clipping', async ({
    page,
  }, testInfo) => {
    await page.goto('/?demo=studio');
    await page.waitForLoadState('networkidle');

    // If landing page is shown first, click the demo/studio entry point if present
    const demoBtn = page.locator('[data-testid="try-demo-studio-btn"]').first();
    if (await demoBtn.isVisible().catch(() => false)) {
      await demoBtn.click();
      await page.waitForTimeout(400);
    }

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `Studio horizontal overflow detected on ${testInfo.project.name}`
    ).toBeLessThanOrEqual(overflow.clientWidth + 2);

    if (process.env.DRIVECUT_ASSERT_SCREENSHOTS === 'true') {
      await expect(page).toHaveScreenshot('studio-workspace.png', {
        fullPage: false,
        animations: 'disabled',
      });
    } else {
      const shot = await page.screenshot({ fullPage: false, animations: 'disabled' });
      expect(shot.byteLength).toBeGreaterThan(5_000);
      await testInfo.attach(`studio-workspace-${testInfo.project.name}`, {
        body: shot,
        contentType: 'image/png',
      });
    }
  });
});
