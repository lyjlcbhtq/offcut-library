import test from 'node:test';
import assert from 'node:assert/strict';
import { limits, planJob, presets, validateJob } from './planner.mjs';

const size = rect => rect.width * rect.height;
const sum = (items, project) => items.reduce((total, item) => total + project(item), 0);
const row = (id, width, height, quantity = 1) => ({ id, label: id, width, height, quantity });
const jobWith = (overrides = {}) => ({
  allowRotation: true,
  offcuts: [],
  fresh: row('A4', 210, 297),
  pieces: [row('card', 105, 148)],
  ...overrides,
});

function checkGuillotine(rectangles) {
  if (rectangles.length === 1) return true;
  // A guillotine pattern admits a full cut that crosses no rectangle interior.
  // Recursing down both sides verifies a physical sequence of straight cuts.
  for (const [axis, extent] of [['x', 'width'], ['y', 'height']]) {
    const ends = new Set(rectangles.map(rect => rect[axis] + rect[extent]));
    for (const cut of ends) {
      const before = rectangles.filter(rect => rect[axis] + rect[extent] <= cut);
      const after = rectangles.filter(rect => rect[axis] >= cut);
      if (!before.length || !after.length || before.length + after.length !== rectangles.length) continue;
      if (checkGuillotine(before) && checkGuillotine(after)) return true;
    }
  }
  return false;
}

function checkPlan(plan, job, useOffcuts) {
  const pieces = new Map(job.pieces.map(piece => [piece.id, piece]));
  const completed = new Map(job.pieces.map(piece => [piece.id, 0]));
  const inventory = new Map();
  for (const stock of useOffcuts ? job.offcuts : []) inventory.set('offcut:' + stock.id, stock);
  inventory.set('fresh:' + job.fresh.id, job.fresh);
  const opened = new Map();
  const placementIds = new Set();
  const sheetIds = new Set();
  for (const sheet of plan.sheets) {
    assert.ok(!sheetIds.has(sheet.id));
    sheetIds.add(sheet.id);
    const key = sheet.source + ':' + sheet.stockId;
    const stock = inventory.get(key);
    assert.ok(stock);
    opened.set(key, (opened.get(key) ?? 0) + 1);
    assert.ok(opened.get(key) <= stock.quantity);
    assert.deepEqual([sheet.width, sheet.height], [stock.width, stock.height]);
    assert.ok(sheet.placements.length > 0);
    for (const cut of sheet.placements) {
      const piece = pieces.get(cut.pieceId);
      assert.ok(piece);
      assert.ok(!placementIds.has(cut.id));
      placementIds.add(cut.id);
      assert.ok(!cut.rotated || job.allowRotation);
      const dimensions = cut.rotated ? [piece.height, piece.width] : [piece.width, piece.height];
      assert.deepEqual([cut.width, cut.height], dimensions);
      completed.set(piece.id, completed.get(piece.id) + 1);
    }
    const rectangles = [...sheet.placements, ...sheet.remnants];
    for (const [index, rect] of rectangles.entries()) {
      assert.ok([rect.x, rect.y, rect.width, rect.height].every(Number.isInteger));
      assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0);
      assert.ok(rect.x + rect.width <= sheet.width && rect.y + rect.height <= sheet.height);
      for (const other of rectangles.slice(index + 1)) {
        const separate = rect.x + rect.width <= other.x || other.x + other.width <= rect.x ||
          rect.y + rect.height <= other.y || other.y + other.height <= rect.y;
        assert.ok(separate, 'Placed pieces and retained rectangles must be mutually disjoint');
      }
    }
    assert.ok(checkGuillotine(rectangles));
    assert.equal(sheet.usedArea, sum(sheet.placements, size));
    assert.equal(sheet.remnantArea, sum(sheet.remnants, size));
    assert.equal(sheet.usedArea + sheet.remnantArea, size(sheet));
  }
  assert.equal(plan.totalPieces, sum(job.pieces, piece => piece.quantity));
  assert.equal(plan.filledPieces, placementIds.size);
  assert.equal(plan.placedArea, sum(plan.sheets, sheet => sheet.usedArea));
  assert.equal(plan.remnantArea, sum(plan.sheets, sheet => sheet.remnantArea));
  assert.equal(plan.openedArea, sum(plan.sheets, size));
  assert.equal(plan.openedArea, plan.placedArea + plan.remnantArea);
  assert.equal(plan.freshSheets, plan.sheets.filter(sheet => sheet.source === 'fresh').length);
  assert.equal(plan.offcutSheets, plan.sheets.filter(sheet => sheet.source === 'offcut').length);
  for (const missing of plan.unfilled) {
    assert.ok(missing.quantity > 0 && missing.reason && missing.reasonCode);
    completed.set(missing.pieceId, completed.get(missing.pieceId) + missing.quantity);
  }
  for (const piece of job.pieces) assert.equal(completed.get(piece.id), piece.quantity);
}

test('gallery run serves the same six requests with three saved trims instead of one A3', () => {
  const { job } = presets[0];
  const { offcutFirst, freshOnly, savedFreshSheets, savedFreshArea, comparisonAvailable } = planJob(job);
  assert.equal(comparisonAvailable, true);
  assert.deepEqual([offcutFirst.filledPieces, freshOnly.filledPieces], [6, 6]);
  assert.deepEqual([offcutFirst.offcutSheets, offcutFirst.freshSheets, freshOnly.freshSheets], [3, 0, 1]);
  assert.deepEqual([savedFreshSheets, savedFreshArea], [1, 420 * 297]);
  const printArea = 4 * 105 * 148 + 2 * 92 * 135;
  assert.equal(printArea, 87000);
  assert.deepEqual([offcutFirst.placedArea, offcutFirst.remnantArea, offcutFirst.openedArea], [printArea, 21450, 108450]);
  assert.deepEqual([freshOnly.placedArea, freshOnly.remnantArea, freshOnly.openedArea], [printArea, 37740, 124740]);
  const remnants = offcutFirst.sheets.flatMap(sheet => sheet.remnants);
  const largest = remnants.reduce((a, b) => size(a) > size(b) ? a : b);
  assert.deepEqual([largest.width, largest.height], [148, 63]);
  checkPlan(offcutFirst, job, true);
  checkPlan(freshOnly, job, false);
});

test('turning bookmarks across saved strips changes whether fresh stock is needed', () => {
  const { job } = presets[1];
  const rotated = planJob(job);
  assert.equal(rotated.savedFreshSheets, 1);
  assert.ok(rotated.offcutFirst.sheets.every(sheet => sheet.placements[0].rotated));
  const fixed = planJob({ ...job, allowRotation: false });
  assert.equal(fixed.savedFreshSheets, 0);
  assert.deepEqual([fixed.offcutFirst.offcutSheets, fixed.offcutFirst.freshSheets], [0, 1]);
  assert.ok(fixed.offcutFirst.sheets.every(sheet => sheet.placements.every(piece => !piece.rotated)));
});

test('shortage retains the useful smaller cuts and withholds incomparable savings', () => {
  const { job } = presets[2];
  const { offcutFirst, freshOnly, comparisonAvailable, savedFreshSheets, savedFreshArea } = planJob(job);
  assert.equal(comparisonAvailable, false);
  assert.deepEqual([savedFreshSheets, savedFreshArea], [null, null]);
  assert.deepEqual([offcutFirst.totalPieces, offcutFirst.filledPieces, freshOnly.filledPieces], [4, 2, 1]);
  assert.deepEqual(offcutFirst.unfilled.map(item => [item.pieceId, item.quantity, item.reasonCode]),
    [['poster', 1, 'size'], ['proof', 1, 'stock-exhausted']]);
  checkPlan(offcutFirst, job, true);
  checkPlan(freshOnly, job, false);
});

test('an unused offcut precedes a partly used fresh sheet, and zero saved sheets is valid', () => {
  const job = jobWith({
    offcuts: [row('saved', 4, 10)],
    fresh: row('blank', 10, 10),
    pieces: [row('large', 6, 10), row('small', 4, 10)],
  });
  const result = planJob(job);
  assert.equal(result.comparisonAvailable, true);
  assert.equal(result.savedFreshSheets, 0);
  assert.deepEqual(result.offcutFirst.sheets.map(sheet => [sheet.source, sheet.placements[0].pieceId]),
    [['fresh', 'large'], ['offcut', 'small']]);
});

test('grouped unfilled items distinguish empty inventory, orientations and separated remnants', () => {
  const emptyFresh = row('blank', 4, 10, 0);
  const empty = planJob(jobWith({ fresh: emptyFresh, pieces: [row('card', 4, 10, 3)] }));
  assert.deepEqual(empty.offcutFirst.unfilled.map(item => [item.quantity, item.reasonCode]), [[3, 'no-stock']]);

  const turned = jobWith({
    allowRotation: false, offcuts: [row('landscape', 10, 4)], fresh: emptyFresh, pieces: [row('portrait', 4, 10)],
  });
  assert.equal(planJob(turned).offcutFirst.unfilled[0].reasonCode, 'rotation-disabled');
  const oneSide = planJob({ ...turned, allowRotation: true });
  assert.equal(oneSide.offcutFirst.filledPieces, 1);
  assert.equal(oneSide.freshOnly.filledPieces, 0);
  assert.equal(oneSide.savedFreshSheets, null);

  const split = planJob(jobWith({ fresh: row('blank', 10, 10), pieces: [row('large', 6, 6), row('small', 5, 5)] }));
  assert.equal(split.freshOnly.remnantArea, 64);
  assert.equal(split.freshOnly.unfilled[0].reasonCode, 'fragmented');
});

test('both modes use the same deterministic heuristic and leave the job unchanged', () => {
  for (const { job } of presets) {
    const original = structuredClone(job);
    const first = planJob(job);
    assert.deepEqual(planJob(job), first);
    assert.deepEqual(job, original);
    const fresh = planJob({ ...job, offcuts: [] });
    assert.deepEqual(fresh.offcutFirst, fresh.freshOnly);
    assert.deepEqual(first.freshOnly, fresh.freshOnly);
  }
});

test('invalid input fails before planning, including integers, bounds and duplicate or absent rows', () => {
  const invalid = [
    null, [], {}, jobWith({ allowRotation: 1 }), jobWith({ offcuts: null }), jobWith({ fresh: undefined }),
    jobWith({ pieces: [] }), jobWith({ offcuts: Array(2) }), jobWith({ pieces: [null] }),
    jobWith({ pieces: [row('p', 1, 2, 0)] }), jobWith({ fresh: row('A4', 210, 297, -1) }),
    jobWith({ pieces: [row('p', 1.1, 4)] }), jobWith({ pieces: [row('p', 0, 4)] }),
    jobWith({ fresh: row('A4', NaN, 297) }), jobWith({ fresh: row('A4', Infinity, 297) }),
    jobWith({ pieces: [row('p', '4', 4)] }), jobWith({ fresh: row('A4', 210, 297, 1.5) }),
    jobWith({ pieces: [row('p', limits.maxDimension + 1, 2)] }), jobWith({ fresh: row('A4', 1, 1, limits.maxQuantity + 1) }),
    jobWith({ pieces: [row('p', 1, 1, limits.maxPieces), row('q', 1, 1)] }),
    jobWith({ pieces: [row('p', 1, 1), row('p', 2, 2)] }), jobWith({ offcuts: [row('a', 1, 1), row('a', 2, 2)] }),
    jobWith({ pieces: [row('', 1, 1)] }), jobWith({ pieces: [{ ...row('p', 1, 1), label: '  ' }] }),
    jobWith({ pieces: [row('w'.repeat(81), 1, 1)] }),
    jobWith({ pieces: Array.from({ length: limits.maxRows + 1 }, (_, i) => row(String(i), 1, 1)) }),
  ];
  for (const job of invalid) {
    assert.ok(validateJob(job).length > 0);
    assert.throws(() => planJob(job), RangeError);
  }
});

test('maximum supported quantity, maximum dimensions and arbitrary string IDs remain exact', () => {
  const job = jobWith({
    offcuts: [row('__proto__', 1, 1, 0)],
    fresh: row('blank', limits.maxDimension, limits.maxDimension, limits.maxQuantity),
    pieces: [row('__proto__', limits.maxDimension, limits.maxDimension, limits.maxPieces)],
  });
  assert.deepEqual(validateJob(job), []);
  const result = planJob(job);
  assert.equal(result.freshOnly.freshSheets, limits.maxPieces);
  assert.equal(result.freshOnly.openedArea, limits.maxPieces * limits.maxDimension ** 2);
  assert.equal(result.freshOnly.remnantArea, 0);
  assert.equal(result.savedFreshArea, 0);
});

test('seeded mixed jobs respect finite inventories, dimensions, guillotine cuts and area conservation', () => {
  let seed = 15961;
  function random(max) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 0x100000000) * max);
  }
  for (let i = 0; i < 125; i++) {
    const job = jobWith({
      allowRotation: Boolean(random(2)),
      fresh: row('fresh', 35 + random(65), 35 + random(85), random(5)),
      offcuts: Array.from({ length: random(5) }, (_, n) => row('trim' + n, 18 + random(75), 18 + random(65), random(4))),
      pieces: Array.from({ length: 1 + random(6) }, (_, n) => row('cut' + n, 4 + random(65), 4 + random(75), 1 + random(4))),
    });
    const result = planJob(job);
    checkPlan(result.offcutFirst, job, true);
    checkPlan(result.freshOnly, job, false);
    assert.equal(result.comparisonAvailable, result.offcutFirst.filledPieces === result.offcutFirst.totalPieces &&
      result.freshOnly.filledPieces === result.freshOnly.totalPieces);
    if (result.comparisonAvailable) {
      assert.equal(result.savedFreshArea, (result.freshOnly.freshSheets - result.offcutFirst.freshSheets) * size(job.fresh));
    } else {
      assert.equal(result.savedFreshArea, null);
    }
  }
});
