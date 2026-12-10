import { limits, planJob, presets, validateJob } from './planner.mjs';

const get = id => document.getElementById(id);
const numbers = new Intl.NumberFormat('en', { maximumFractionDigits: 6 });
const format = value => numbers.format(value);
const counted = (count, singular, plural = `${singular}s`) => `${format(count)} ${count === 1 ? singular : plural}`;
const size = rect => `${format(rect.width)} × ${format(rect.height)}`;
const areaInMetres = mm2 => format(mm2 / 1_000_000);
const copy = value => structuredClone(value);

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

let job = copy(presets[0].job);
let presetId = presets[0].id;
let result = null;
let mode = 'offcutFirst';
let sheetIndex = 0;
let serial = 0;
let tour = null;
let timer = 0;

const groups = {
  offcuts: { target: 'offcut-rows', name: 'Offcut', empty: 'The offcut shelf is empty.' },
  fresh: { target: 'fresh-rows', name: 'Fresh stock' },
  pieces: { target: 'piece-rows', name: 'Print piece', empty: 'Add a piece to plan a print run.' },
};

function renderEditors() {
  for (const [group, definition] of Object.entries(groups)) {
    const destination = get(definition.target);
    const rows = group === 'fresh' ? [job.fresh] : job[group];
    destination.replaceChildren();
    if (!rows.length) {
      destination.append(element('p', 'empty-copy', definition.empty));
      continue;
    }
    const labels = element('div', 'edit-grid edit-labels');
    labels.setAttribute('aria-hidden', 'true');
    for (const label of ['Name', 'Width', 'Height', 'Qty']) labels.append(element('span', '', label));
    destination.append(labels);
    rows.forEach((item, index) => {
      const row = element('div', `edit-grid item-row ${group === 'fresh' ? 'fresh-grid' : ''}`);
      const rowName = group === 'fresh' ? definition.name : `${definition.name} ${index + 1}`;
      for (const key of ['label', 'width', 'height', 'quantity']) {
        const input = element('input');
        input.dataset.group = group;
        input.dataset.item = item.id;
        input.dataset.key = key;
        input.required = true;
        input.setAttribute('aria-label', `${rowName} ${key === 'label' ? 'name' : key}${key === 'width' || key === 'height' ? ' in millimetres' : ''}`);
        if (key === 'label') {
          input.type = 'text';
          input.maxLength = 80;
        } else {
          input.type = 'number';
          input.inputMode = 'numeric';
          input.min = key === 'quantity' && group !== 'pieces' ? '0' : '1';
          input.max = String(key === 'quantity' ? limits.maxQuantity : limits.maxDimension);
          input.step = '1';
        }
        input.value = item[key] ?? '';
        row.append(input);
      }
      if (group !== 'fresh') {
        const remove = element('button', 'remove-row', '×');
        remove.type = 'button';
        remove.dataset.remove = group;
        remove.dataset.item = item.id;
        remove.setAttribute('aria-label', `Remove ${rowName.toLowerCase()}`);
        row.append(remove);
      }
      destination.append(row);
    });
  }
  get('allow-rotation').checked = job.allowRotation;
  for (const button of get('job-form').querySelectorAll('[data-add]')) {
    button.disabled = job[button.dataset.add].length >= limits.maxRows;
  }
  get('preset').value = presetId;
}

function markCustom() {
  presetId = 'custom';
  get('preset').value = presetId;
}

function metric(target, value, unit) {
  const node = get(target);
  node.replaceChildren(document.createTextNode(value));
  if (unit) node.append(element('small', '', ` ${unit}`));
}

function drawSummary() {
  const ready = result?.comparisonAvailable;
  const extra = ready && result.savedFreshSheets < 0;
  get('saved-count').previousElementSibling.textContent = extra ? 'Extra fresh sheets' : 'Fresh sheets saved';
  get('saved-area').previousElementSibling.textContent = extra ? 'Extra fresh paper' : 'Fresh paper avoided';
  get('saved-area').nextElementSibling.textContent = extra ? 'Area of additional fresh sheets' : 'Area of unopened fresh sheets';
  metric('saved-count', ready ? format(Math.abs(result.savedFreshSheets)) : '—');
  metric('saved-area', ready ? areaInMetres(Math.abs(result.savedFreshArea)) : '—', ready ? 'm²' : '');
  get('saved-area').title = ready ? `${format(Math.abs(result.savedFreshArea))} mm²` : '';
  get('saved-detail').textContent = ready ? 'Compared with fresh stock only' : result ? 'Both plans need to fill the job' : 'Check the stock and print sizes';
  const count = get('placed-count');
  count.replaceChildren();
  if (result) {
    const { filledPieces, totalPieces } = result.offcutFirst;
    count.append(document.createTextNode(format(filledPieces)), element('span', 'fraction', ` / ${format(totalPieces)}`));
    get('placed-detail').textContent = filledPieces === totalPieces ? 'Full job, using offcuts first' : `${counted(totalPieces - filledPieces, 'piece')} unplaced with offcuts first`;
  } else {
    count.textContent = '—';
    get('placed-detail').textContent = 'Using offcuts first';
  }
}

function drawComparison() {
  const baseline = result?.freshOnly;
  const preferred = result?.offcutFirst;
  const maximum = result ? Math.max(1, preferred.freshSheets, baseline.freshSheets) : 1;
  for (const [suffix, plan] of [['offcut', preferred], ['fresh', baseline]]) {
    get(`compare-${suffix}`).textContent = plan ? counted(plan.freshSheets, 'new sheet') : '—';
    get(`bar-${suffix}`).style.width = `${plan ? 100 * plan.freshSheets / maximum : 0}%`;
  }
  let note = 'Enter valid stock and piece sizes to compare the two plans.';
  if (result && !result.comparisonAvailable) {
    note = `Offcuts first fills ${preferred.filledPieces}/${preferred.totalPieces} pieces. Fresh only fills ${baseline.filledPieces}/${baseline.totalPieces}. A savings figure needs two complete print runs.`;
  } else if (result) {
    const amount = format(Math.abs(result.savedFreshArea));
    const difference = result.savedFreshArea < 0 ? `${amount} mm² more fresh paper` : `${amount} mm² less fresh paper`;
    const outcome = result.savedFreshArea ? `Offcuts first uses ${difference}.` : 'Both plans open the same amount of fresh stock.';
    note = `${outcome} Both place ${counted(preferred.filledPieces, 'print piece')} (${format(preferred.placedArea)} mm²). The offcuts-first layout leaves ${format(preferred.remnantArea)} mm² on its opened sheets.`;
  }
  get('comparison-note').textContent = note;
}

function drawUnfilled(plan) {
  const region = get('unfilled');
  region.replaceChildren();
  region.hidden = !plan?.unfilled.length;
  if (region.hidden) return;
  region.append(element('strong', '', `${counted(plan.totalPieces - plan.filledPieces, 'piece')} still needed`));
  const list = element('ul');
  for (const item of plan.unfilled) list.append(element('li', '', `${item.quantity} × ${item.label}. ${item.reason}`));
  region.append(list);
}

function pieceStyle(pieceId) {
  const index = job.pieces.findIndex(piece => piece.id === pieceId);
  const letter = String.fromCharCode(65 + index % 26);
  return { code: index < 26 ? letter : `A${letter}`, color: `swatch-${index % 6}` };
}

function makeBox(rect, sheet, code, label, color, isRemnant = false) {
  const box = element('div', `board-box ${color}${isRemnant ? ' remnant' : ''}`);
  box.style.left = `${rect.x / sheet.width * 100}%`;
  box.style.top = `${rect.y / sheet.height * 100}%`;
  box.style.width = `${rect.width / sheet.width * 100}%`;
  box.style.height = `${rect.height / sheet.height * 100}%`;
  box.dataset.width = rect.width;
  box.dataset.height = rect.height;
  box.append(element('span', 'box-code', code), element('span', 'box-name', label), element('span', 'box-dim', `${size(rect)} mm`));
  box.title = `${code} · ${label} · ${size(rect)} mm, at (${format(rect.x)}, ${format(rect.y)})${rect.rotated ? ', rotated 90°' : ''}`;
  return box;
}

function legendEntry(color, code, label) {
  const item = element('span', 'key-entry');
  const chip = element('i', `key-chip ${color}`);
  chip.setAttribute('aria-hidden', 'true');
  item.append(chip);
  if (code) item.append(element('b', '', code));
  item.append(document.createTextNode(label));
  return item;
}

function positionBoard() {
  const sheet = result?.[mode].sheets[sheetIndex];
  if (!sheet) return;
  const available = get('drawing-area');
  const scale = Math.min(available.clientWidth / sheet.width, available.clientHeight / sheet.height);
  const frame = get('sheet-frame');
  frame.style.width = `${sheet.width * scale}px`;
  frame.style.height = `${sheet.height * scale}px`;
  for (const box of get('sheet-board').children) {
    const width = Number(box.dataset.width) * scale;
    const height = Number(box.dataset.height) * scale;
    box.classList.toggle('show-code', width >= 22 && height >= 15);
    box.classList.toggle('show-name', width >= 75 && height >= 43);
    box.classList.toggle('show-dim', width >= 89 && height >= 60);
  }
}

function drawSheet(sheet) {
  const board = get('sheet-board');
  const key = get('layout-key');
  const remnants = get('remnant-list');
  const coordinates = get('coordinate-rows');
  board.replaceChildren();
  key.replaceChildren();
  remnants.replaceChildren();
  coordinates.replaceChildren();
  get('sheet-frame').hidden = !sheet;
  get('drawing-empty').hidden = Boolean(sheet);
  get('coordinates').hidden = !sheet;
  get('sheet-kind').hidden = !sheet;
  if (!sheet) {
    const message = result ? 'This plan has no opened sheets to preview.' : 'Complete the stock and piece sizes to draw a layout.';
    get('drawing-empty').textContent = message;
    get('sheet-description').textContent = message;
    get('remnant-total').textContent = '';
    remnants.append(element('span', 'empty-copy', 'No sheet selected.'));
    key.hidden = true;
    return;
  }
  key.hidden = false;
  get('sheet-kind').textContent = sheet.source === 'fresh' ? 'Fresh stock' : 'Offcut';
  get('sheet-kind').dataset.source = sheet.source;
  get('width-note').textContent = `${format(sheet.width)} mm`;
  get('height-note').textContent = `${format(sheet.height)} mm`;
  get('sheet-description').textContent = `${sheet.label}, ${size(sheet)} millimetres. ${counted(sheet.placements.length, 'print piece')} and ${counted(sheet.remnants.length, 'remnant')}. Exact positions are in Cut coordinates.`;
  get('remnant-total').textContent = `${format(sheet.remnantArea)} mm²`;
  const perType = new Map();
  for (const placement of sheet.placements) {
    const style = pieceStyle(placement.pieceId);
    const ordinal = (perType.get(placement.pieceId) || 0) + 1;
    perType.set(placement.pieceId, ordinal);
    const code = `${style.code}${ordinal}`;
    board.append(makeBox(placement, sheet, code, placement.label, style.color));
    const row = element('tr');
    for (const cell of [`${code} · ${placement.label}`, `${format(placement.x)}, ${format(placement.y)}`, size(placement), placement.rotated ? '90°' : '0°']) row.append(element('td', '', cell));
    coordinates.append(row);
  }
  for (const [pieceId, quantity] of perType) {
    const piece = job.pieces.find(item => item.id === pieceId);
    const style = pieceStyle(pieceId);
    key.append(legendEntry(style.color, style.code, `${piece.label} × ${quantity}`));
  }
  sheet.remnants.forEach((rect, index) => {
    const code = `r.${index + 1}`;
    board.append(makeBox(rect, sheet, code, 'Remnant', 'remnant-pattern', true));
    const chip = element('span', 'remnant-chip', `${code} · ${size(rect)} mm`);
    chip.title = `Origin (${format(rect.x)}, ${format(rect.y)}) mm from top left`;
    remnants.append(chip);
  });
  if (sheet.remnants.length) key.append(legendEntry('remnant-pattern', 'r.', 'Remnant'));
  else remnants.append(element('span', 'empty-copy', 'This sheet is fully used.'));
  positionBoard();
}

function drawLayout() {
  const plan = result?.[mode];
  const select = get('sheet-select');
  const sheets = plan?.sheets ?? [];
  sheetIndex = Math.max(0, Math.min(sheetIndex, sheets.length - 1));
  get('mode-offcut').setAttribute('aria-pressed', String(mode === 'offcutFirst'));
  get('mode-fresh').setAttribute('aria-pressed', String(mode === 'freshOnly'));
  drawUnfilled(plan);
  select.replaceChildren();
  if (sheets.length) {
    sheets.forEach((sheet, index) => select.add(new Option(`${index + 1} of ${sheets.length} · ${sheet.label}`, String(index))));
    select.value = String(sheetIndex);
  } else select.add(new Option('No opened sheets', ''));
  select.disabled = sheets.length < 2;
  get('previous-sheet').disabled = sheetIndex === 0;
  get('next-sheet').disabled = sheetIndex >= sheets.length - 1;
  drawSheet(sheets[sheetIndex]);
}

function recompute() {
  const errors = validateJob(job);
  const validation = get('validation');
  validation.replaceChildren();
  validation.hidden = !errors.length;
  if (errors.length) {
    validation.append(element('strong', '', 'Check the job details'));
    const list = element('ul');
    for (const message of errors) list.append(element('li', '', message));
    validation.append(list);
  }
  result = errors.length ? null : planJob(job);
  drawSummary();
  drawComparison();
  drawLayout();
  const status = result ? `${result.offcutFirst.filledPieces} of ${result.offcutFirst.totalPieces} print pieces placed using offcuts first.` : 'The layout needs valid job details.';
  get('status-message').textContent = status;
}

function setPreset(id) {
  const preset = presets.find(item => item.id === id);
  if (!preset) return;
  job = copy(preset.job);
  presetId = id;
  mode = 'offcutFirst';
  sheetIndex = 0;
  renderEditors();
  recompute();
}

get('preset').add(new Option('Custom job', 'custom'));
get('preset').options[0].disabled = true;
for (const preset of presets) get('preset').add(new Option(preset.name, preset.id));
get('preset').addEventListener('change', event => setPreset(event.target.value));
get('job-form').addEventListener('submit', event => event.preventDefault());
get('job-form').addEventListener('input', event => {
  const input = event.target;
  if (input.id === 'allow-rotation') {
    job.allowRotation = input.checked;
  } else if (input.dataset.key) {
    const { group, item, key } = input.dataset;
    const row = group === 'fresh' ? job.fresh : job[group].find(row => row.id === item);
    row[key] = input.type === 'number' ? (input.value === '' ? null : input.valueAsNumber) : input.value;
    input.setAttribute('aria-invalid', String(!input.validity.valid || (key === 'label' && !input.value.trim())));
  } else return;
  markCustom();
  recompute();
});

get('job-form').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const group = button.dataset.add || button.dataset.remove;
  if (!group) return;
  let focusOn;
  if (button.dataset.add) {
    if (job[group].length >= limits.maxRows) return;
    const id = `custom-${group}-${++serial}`;
    const isOffcut = group === 'offcuts';
    job[group].push({ id, label: isOffcut ? 'New offcut' : 'New piece', width: isOffcut ? 150 : 75, height: isOffcut ? 100 : 50, quantity: 1 });
    focusOn = `[data-item="${id}"][data-key="label"]`;
  } else {
    const index = job[group].findIndex(row => row.id === button.dataset.item);
    if (index < 0) return;
    job[group].splice(index, 1);
    focusOn = `[data-add="${group}"]`;
  }
  markCustom();
  renderEditors();
  recompute();
  const control = get('job-form').querySelector(focusOn);
  control?.focus({ preventScroll: true });
  if (control instanceof HTMLInputElement) control.select();
});

for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    sheetIndex = 0;
    drawLayout();
  });
}
get('sheet-select').addEventListener('change', event => {
  sheetIndex = Number(event.target.value);
  drawLayout();
});
for (const [id, delta] of [['previous-sheet', -1], ['next-sheet', 1]]) {
  get(id).addEventListener('click', () => { sheetIndex += delta; drawLayout(); });
}
new ResizeObserver(positionBoard).observe(get('drawing-area'));

function stopTimer() {
  clearTimeout(timer);
  timer = 0;
}

function scheduleTour() {
  stopTimer();
  if (!tour?.playing || tour.step >= 2) return;
  timer = window.setTimeout(() => showStep(tour.step + 1), 9000);
}

function aimTour(target) {
  const rect = target.getBoundingClientRect();
  const panel = get('tour-panel').getBoundingClientRect();
  const below = rect.left < panel.right && rect.right > panel.left ? panel.top - 15 : innerHeight - 14;
  if (rect.top >= 12 && rect.bottom <= below) return;
  const space = Math.max(20, (below - Math.min(rect.height, below - 20)) / 2);
  window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - space), behavior: 'instant' });
}

function showStep(step) {
  if (!tour) return;
  tour.step = step;
  if (step === 2) tour.playing = false;
  const preferred = result.offcutFirst;
  const baseline = result.freshOnly;
  const sheetWithTurn = preferred.sheets.find(sheet => sheet.placements.some(piece => piece.rotated)) ?? preferred.sheets[0];
  const biggestRemnant = [...sheetWithTurn.remnants].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const stockCount = job.offcuts.reduce((sum, row) => sum + row.quantity, 0);
  const stages = [
    { region: 'offcut-section', title: 'Start with the shelf', text: `The gallery needs four display cards and two exhibit labels. Its stockroom has ${counted(stockCount, 'saved trim')} and ${counted(job.fresh.quantity, 'fresh A3 sheet')}.` },
    { region: 'layout', title: 'Read the cut sheet', text: `On ${sheetWithTurn.label}, two exhibit labels fit when one turns 90°. The hatched ${size(biggestRemnant)} mm rectangle can return to the shelf.` },
    { region: 'comparison', title: 'Compare the same print run', text: `Both layouts fill all ${preferred.totalPieces} pieces. Offcuts first opens ${preferred.freshSheets} fresh sheets. Fresh only opens ${baseline.freshSheets}. That preserves ${format(result.savedFreshArea)} mm² of new paper.` },
  ];
  if (step === 1) {
    mode = 'offcutFirst';
    sheetIndex = preferred.sheets.indexOf(sheetWithTurn);
    drawLayout();
  }
  document.querySelector('.tour-target')?.classList.remove('tour-target');
  const stage = stages[step];
  const target = get(stage.region);
  target.classList.add('tour-target');
  document.body.dataset.tourStep = String(step + 1);
  get('tour-step').textContent = `Guided example · ${step + 1} of 3`;
  get('tour-title').textContent = stage.title;
  get('tour-text').textContent = stage.text;
  get('tour-back').disabled = step === 0;
  get('tour-next').textContent = step === 2 ? 'Finish' : 'Next →';
  get('tour-play').textContent = step === 2 ? 'Replay' : tour.playing ? 'Pause' : 'Auto-play';
  get('tour-panel').hidden = false;
  requestAnimationFrame(() => { if (tour?.step === step) aimTour(target); });
  scheduleTour();
}

function startTour() {
  if (tour) { get('tour-next').focus(); return; }
  const snapshot = { job: copy(job), presetId, mode, sheetIndex, scrollY: window.scrollY };
  tour = { step: 0, playing: !matchMedia('(prefers-reduced-motion: reduce)').matches, snapshot };
  setPreset(presets[0].id);
  document.body.classList.add('touring');
  get('job-form').inert = true;
  get('preset').disabled = true;
  showStep(0);
}

function finishTour() {
  if (!tour) return;
  const saved = tour.snapshot;
  tour = null;
  stopTimer();
  document.querySelector('.tour-target')?.classList.remove('tour-target');
  document.body.classList.remove('touring');
  delete document.body.dataset.tourStep;
  get('job-form').inert = false;
  get('preset').disabled = false;
  get('tour-panel').hidden = true;
  if (location.hash === '#walkthrough') history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  ({ job, presetId, mode, sheetIndex } = saved);
  renderEditors();
  recompute();
  get('start-tour').focus({ preventScroll: true });
  window.scrollTo({ top: saved.scrollY, behavior: 'instant' });
}

get('start-tour').addEventListener('click', () => {
  startTour();
  get('tour-next').focus({ preventScroll: true });
});
get('tour-close').addEventListener('click', finishTour);
get('tour-back').addEventListener('click', () => showStep(tour.step - 1));
get('tour-next').addEventListener('click', () => tour.step === 2 ? finishTour() : showStep(tour.step + 1));
get('tour-play').addEventListener('click', () => {
  if (tour.step === 2) { tour.playing = true; showStep(0); return; }
  tour.playing = !tour.playing;
  showStep(tour.step);
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && tour) finishTour(); });
window.addEventListener('hashchange', () => { if (location.hash === '#walkthrough' && !tour) startTour(); });

renderEditors();
recompute();
if (new URLSearchParams(location.search).get('walkthrough') === '1' || location.hash === '#walkthrough') startTour();
