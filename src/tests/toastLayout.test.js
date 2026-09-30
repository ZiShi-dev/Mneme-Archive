import test from "node:test";
import assert from "node:assert/strict";
import { clampToastInsets, placeToastHorizontally } from "../lib/ui/toastLayout.js";

test("clampToastInsets keeps a toast band above the phone nav", () => {
  const insets = clampToastInsets(88, 96, 800);
  assert.equal(insets.top, 88);
  assert.equal(insets.bottom, 96);
  assert.ok(800 - insets.top - insets.bottom >= 72);
});

test("clampToastInsets keeps the nav clearance when the header is tall", () => {
  const insets = clampToastInsets(700, 120, 760);
  assert.equal(insets.bottom, 120);
  assert.equal(insets.top, 568);
  assert.equal(760 - insets.top - insets.bottom, 72);
});

test("placeToastHorizontally stays inside a narrow phone frame", () => {
  const box = placeToastHorizontally({
    frameLeft: 120,
    frameRight: 550,
    viewWidth: 900,
    rtl: true,
  });
  assert.equal(box.left, 136);
  assert.equal(box.right, 366);
  assert.ok(900 - box.right <= 550);
  assert.ok(box.left >= 120);
});

test("placeToastHorizontally pins a short toast to the inline end on a wide column", () => {
  const rtl = placeToastHorizontally({
    frameLeft: 200,
    frameRight: 1200,
    viewWidth: 1400,
    rtl: true,
  });
  assert.equal(rtl.left, 216);
  assert.equal(1400 - rtl.right - rtl.left, 360);

  const ltr = placeToastHorizontally({
    frameLeft: 200,
    frameRight: 1200,
    viewWidth: 1400,
    rtl: false,
  });
  assert.equal(ltr.right, 216);
  assert.equal(1400 - ltr.right - ltr.left, 360);
  assert.ok(ltr.left >= 200);
});
