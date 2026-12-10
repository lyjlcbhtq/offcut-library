// All measurements are whole millimetres. A cut has zero width in this model.
// Each cut runs across one current rectangle. The heuristic never backtracks.

export const presets = [
  {
    id: 'gallery',
    name: 'Gallery card run',
    description: 'Four display cards and two labels for a campus exhibition. Three saved trims are available beside the A3 stack.',
    job: {
      allowRotation: true,
      offcuts: [
        { id: 'cover', label: 'Cover trim', width: 225, height: 160, quantity: 1 },
        { id: 'ivory', label: 'Ivory end cut', width: 240, height: 155, quantity: 1 },
        { id: 'poster', label: 'Poster trim', width: 235, height: 150, quantity: 1 },
      ],
      fresh: { id: 'a3', label: 'A3 sheet', width: 420, height: 297, quantity: 3 },
      pieces: [
        { id: 'card', label: 'Display card', width: 105, height: 148, quantity: 4 },
        { id: 'label', label: 'Exhibit label', width: 92, height: 135, quantity: 2 },
      ],
    },
  },
  {
    id: 'rotation',
    name: 'Bookmark strips',
    description: 'Two tall bookmarks fit the saved horizontal strips after a quarter-turn. Switch rotation off to compare.',
    job: {
      allowRotation: true,
      offcuts: [{ id: 'strip', label: 'Binding strip', width: 170, height: 58, quantity: 2 }],
      fresh: { id: 'a4', label: 'A4 sheet', width: 210, height: 297, quantity: 1 },
      pieces: [{ id: 'bookmark', label: 'Bookmark', width: 45, height: 160, quantity: 2 }],
    },
  },
  {
    id: 'shortage',
    name: 'Short on stock',
    description: 'The shelf has one A4 sheet and one small trim. Only one full-page proof fits. The poster exceeds both stock sizes.',
    job: {
      allowRotation: true,
      offcuts: [{ id: 'half', label: 'Proof trim', width: 105, height: 148, quantity: 1 }],
      fresh: { id: 'a4', label: 'A4 sheet', width: 210, height: 297, quantity: 1 },
      pieces: [
        { id: 'poster', label: 'Oversize poster', width: 320, height: 220, quantity: 1 },
        { id: 'proof', label: 'Full-page proof', width: 210, height: 297, quantity: 2 },
        { id: 'swatch', label: 'Colour swatch', width: 105, height: 148, quantity: 1 },
      ],
    },
  },
];

export const limits = Object.freeze({ maxDimension: 10000, maxRows: 40, maxQuantity: 256, maxPieces: 256 });

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const area = rect => rect.width * rect.height;

function validateRows(rows, name, minimumQuantity, errors) {
  if (!Array.isArray(rows) || rows.length > limits.maxRows) {
    errors.push(`${name} must be a list of up to ${limits.maxRows} rows.`);
    return;
  }
  const ids = new Set();
  for (const [index, row] of rows.entries()) {
    const location = `${name}, row ${index + 1}`;
    if (!isRecord(row)) {
      errors.push(`${location} must describe a rectangle.`);
      continue;
    }
    for (const key of ['id', 'label']) {
      if (typeof row[key] !== 'string' || !row[key].trim() || row[key].length > 80) {
        errors.push(`${location} needs a ${key} between 1 and 80 characters.`);
      }
    }
    if (ids.has(row.id)) errors.push(`${location} has a repeated ID.`);
    ids.add(row.id);
    if (![row.width, row.height].every(dimension => inRange(dimension, 1, limits.maxDimension))) {
      errors.push(`${location} dimensions must be whole millimetres from 1 to ${limits.maxDimension}.`);
    }
    if (!inRange(row.quantity, minimumQuantity, limits.maxQuantity)) {
      errors.push(`${location} quantity must be a whole number from ${minimumQuantity} to ${limits.maxQuantity}.`);
    }
  }
}

export function validateJob(job) {
  if (!isRecord(job)) return ['Enter a print job to plan.'];
  const errors = [];
  if (typeof job.allowRotation !== 'boolean') errors.push('Choose whether 90° rotation is allowed.');
  validateRows(job.offcuts, 'Offcuts', 0, errors);
  validateRows([job.fresh], 'Fresh stock', 0, errors);
  validateRows(job.pieces, 'Requested pieces', 1, errors);
  if (Array.isArray(job.pieces) && job.pieces.length <= limits.maxRows) {
    if (job.pieces.length === 0) errors.push('Add at least one requested piece.');
    const count = job.pieces.reduce((sum, row) => sum + (Number.isInteger(row?.quantity) ? row.quantity : 0), 0);
    if (count > limits.maxPieces) errors.push(`A job can request at most ${limits.maxPieces} pieces in total.`);
  }
  return errors;
}

function availableSpaces(sheets, inventory) {
  const spaces = [];
  for (const sheet of sheets) {
    sheet.remnants.forEach((rect, index) => {
      spaces.push({ rect, sheet, index, priority: sheet.source === 'offcut' ? 0 : 2 });
    });
  }
  for (const stock of inventory) {
    if (stock.remaining > 0) {
      spaces.push({ rect: stock, stock, priority: stock.source === 'offcut' ? 1 : 3 });
    }
  }
  return spaces;
}

function outranks(rank, previous) {
  if (!previous) return true;
  for (let i = 0; i < rank.length; i++) {
    if (rank[i] !== previous.rank[i]) return rank[i] < previous.rank[i];
  }
  return false;
}

function bestFit(spaces, piece, allowRotation) {
  let best = null;
  const orientations = [{ width: piece.width, height: piece.height, rotated: false }];
  if (allowRotation && piece.width !== piece.height) {
    orientations.push({ width: piece.height, height: piece.width, rotated: true });
  }
  for (const space of spaces) {
    for (const shape of orientations) {
      const dx = space.rect.width - shape.width;
      const dy = space.rect.height - shape.height;
      if (dx < 0 || dy < 0) continue;
      // Open offcut, unopened offcut, open fresh sheet, unopened fresh sheet.
      // Ties favor the tightest area, then short-side fit, then natural orientation.
      const rank = [space.priority, area(space.rect) - area(piece), Math.min(dx, dy), Math.max(dx, dy), Number(shape.rotated)];
      if (outranks(rank, best)) best = { space, shape, rank };
    }
  }
  return best;
}

function openSheet(stock) {
  const ordinal = stock.quantity - stock.remaining + 1;
  stock.remaining--;
  return {
    id: `${stock.source}:${stock.id}:${ordinal}`,
    stockId: stock.id,
    ordinal,
    label: stock.label,
    source: stock.source,
    width: stock.width,
    height: stock.height,
    placements: [],
    remnants: [{ x: 0, y: 0, width: stock.width, height: stock.height }],
    usedArea: 0,
    remnantArea: area(stock),
  };
}

function splitRectangle(rect, width, height) {
  const dx = rect.width - width;
  const dy = rect.height - height;
  // Keep the larger full-length strip. The other offcut ends at the first cut.
  const cutVerticallyFirst = dx * rect.height > rect.width * dy;
  return [
    { x: rect.x + width, y: rect.y, width: dx, height: cutVerticallyFirst ? rect.height : height },
    { x: rect.x, y: rect.y + height, width: cutVerticallyFirst ? width : rect.width, height: dy },
  ].filter(remnant => remnant.width > 0 && remnant.height > 0);
}

function placePiece(match, sheets, piece, ordinal) {
  const { space, shape } = match;
  const sheet = space.sheet ?? openSheet(space.stock);
  if (!space.sheet) sheets.push(sheet);
  const index = space.index ?? 0;
  const rect = sheet.remnants[index];
  sheet.placements.push({
    id: `${piece.id}:${ordinal}`, pieceId: piece.id, label: piece.label,
    x: rect.x, y: rect.y, ...shape,
  });
  sheet.remnants.splice(index, 1, ...splitRectangle(rect, shape.width, shape.height));
  sheet.usedArea += area(shape);
  sheet.remnantArea -= area(shape);
}

function explainShortfall(spaces, inventory, piece, allowRotation) {
  const fits = (rect, width, height) => width <= rect.width && height <= rect.height;
  if (!allowRotation && spaces.some(({ rect }) => fits(rect, piece.height, piece.width))) {
    return { reasonCode: 'rotation-disabled', reason: 'A remaining rectangle can fit this piece after a 90° turn. Rotation is off.' };
  }
  const stock = inventory.filter(sheet => sheet.quantity > 0);
  if (stock.length === 0) return { reasonCode: 'no-stock', reason: 'No sheets are available in this plan.' };
  const originallyFits = stock.some(rect => fits(rect, piece.width, piece.height) || (allowRotation && fits(rect, piece.height, piece.width)));
  if (!originallyFits) return { reasonCode: 'size', reason: 'No stocked sheet fits these dimensions in the permitted orientation.' };
  const availableArea = spaces.reduce((sum, space) => sum + area(space.rect) * (space.stock?.remaining ?? 1), 0);
  if (availableArea >= area(piece)) {
    return { reasonCode: 'fragmented', reason: 'The remaining area is spread across rectangles with no single fit for this piece.' };
  }
  return { reasonCode: 'stock-exhausted', reason: 'The remaining stock has less area than one more piece requires.' };
}

function makePlan(job, useOffcuts) {
  const inventory = [];
  if (useOffcuts) {
    for (const row of job.offcuts) inventory.push({ ...row, source: 'offcut', remaining: row.quantity });
  }
  inventory.push({ ...job.fresh, source: 'fresh', remaining: job.fresh.quantity });
  const pieces = [...job.pieces].sort((a, b) =>
    area(b) - area(a) || Math.max(b.width, b.height) - Math.max(a.width, a.height)
  );
  const sheets = [];
  const unfilled = [];
  let filledPieces = 0;
  for (const piece of pieces) {
    for (let ordinal = 1; ordinal <= piece.quantity; ordinal++) {
      const spaces = availableSpaces(sheets, inventory);
      const match = bestFit(spaces, piece, job.allowRotation);
      if (!match) {
        const reason = explainShortfall(spaces, inventory, piece, job.allowRotation);
        unfilled.push({ pieceId: piece.id, label: piece.label, quantity: piece.quantity - ordinal + 1, ...reason });
        break;
      }
      placePiece(match, sheets, piece, ordinal);
      filledPieces++;
    }
  }
  const freshSheets = sheets.filter(sheet => sheet.source === 'fresh').length;
  return {
    sheets, unfilled, filledPieces,
    totalPieces: pieces.reduce((sum, piece) => sum + piece.quantity, 0),
    placedArea: sheets.reduce((sum, sheet) => sum + sheet.usedArea, 0),
    remnantArea: sheets.reduce((sum, sheet) => sum + sheet.remnantArea, 0),
    openedArea: sheets.reduce((sum, sheet) => sum + area(sheet), 0),
    freshSheets,
    offcutSheets: sheets.length - freshSheets,
  };
}

export function planJob(job) {
  const errors = validateJob(job);
  if (errors.length) throw new RangeError(errors.join(' '));
  const offcutFirst = makePlan(job, true);
  const freshOnly = makePlan(job, false);
  const comparisonAvailable = offcutFirst.unfilled.length === 0 && freshOnly.unfilled.length === 0;
  const savedFreshSheets = comparisonAvailable ? freshOnly.freshSheets - offcutFirst.freshSheets : null;
  return {
    offcutFirst, freshOnly, comparisonAvailable, savedFreshSheets,
    savedFreshArea: comparisonAvailable ? savedFreshSheets * area(job.fresh) : null,
  };
}
