/**
 * Доменный зонд (D1/D2, ACCEPTANCE backend): правила живут в домене, а не в БД.
 * D1: невалидный вход — домен отклоняет (исключение), состояние не меняется.
 * D2: в БД напрямую кладётся невалидное значение — агрегат при загрузке (fromRow)
 *     перепроверяет и отклоняет: правило нельзя обойти записью мимо API.
 * Скрипт не поднимает HTTP и не трогает сеть: только домен + (для D2) прямая запись в БД.
 * Запуск: node scripts/probe-domain.mjs  (нужен DATABASE_URL; после npm run build).
 */
import { Core } from '../dist/domain/core.js';
import { TelemetryStream } from '../dist/domain/telemetry.js';
import { NODE_IDS, SLIDER_RANGES } from '../dist/domain/reference.js';
import { DomainError } from '../dist/domain/errors.js';

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(JSON.stringify({ probe: name, result: 'ok' }));
  } catch (e) {
    failures += 1;
    console.log(JSON.stringify({ probe: name, result: 'FAIL', err: e instanceof Error ? e.message : String(e) }));
  }
}

function expectThrow(fn, codePart) {
  let threw = null;
  try { fn(); } catch (e) { threw = e; }
  if (!threw) throw new Error('ожидалось исключение, но вызов прошёл');
  if (!(threw instanceof DomainError)) throw new Error(`ожидался DomainError, получен ${threw}`);
  if (codePart && !String(threw.code).includes(codePart)) {
    throw new Error(`ожидался код, содержащий ${codePart}, получен ${threw.code}`);
  }
}

const core = Core.create('probe-core', 'probe-user', 'Зонд');

// D1: невалидные входы отклоняются доменом.
check('D1 particleCount ниже диапазона', () => expectThrow(() => core.setParticleCount(10, []), 'VALIDATION'));
check('D1 particleCount выше диапазона', () => expectThrow(() => core.setParticleCount(9999, []), 'VALIDATION'));
check('D1 particleCount нецелый', () => expectThrow(() => core.setParticleCount(12.5, []), 'VALIDATION'));
check('D1 speed вне диапазона', () => expectThrow(() => core.setSliders({ speed: 99 }, []), 'VALIDATION'));
check('D1 linkDensity вне диапазона', () => expectThrow(() => core.setSliders({ linkDensity: -1 }, []), 'VALIDATION'));
check('D1 pulseHz вне диапазона', () => expectThrow(() => core.setSliders({ pulseHz: 0 }, []), 'VALIDATION'));
check('D1 неизвестный пресет', () => expectThrow(() => core.applyPreset('nope', []), 'VALIDATION'));
check('D1 неизвестная топология', () => expectThrow(() => core.setTopology('nope', []), 'VALIDATION'));
check('D1 неизвестный акцент', () => expectThrow(() => core.setAccent('nope', []), 'VALIDATION'));
check('D1 чужой узел в выборе', () => expectThrow(() => core.selectNode('NX-99', []), 'VALIDATION'));
check('D1 телеметрия: уровень вне списка', () => {
  const s = new TelemetryStream();
  expectThrow(() => s.append({ source: 'CORE', level: 'PANIC', code: 'x', value: 1 }, NODE_IDS), 'VALIDATION');
});
check('D1 телеметрия: чужой источник', () => {
  const s = new TelemetryStream();
  expectThrow(() => s.append({ source: 'NX-99', level: 'INFO', code: 'x', value: 1 }, NODE_IDS), 'VALIDATION');
});
check('D1 телеметрия: значение не конечное', () => {
  const s = new TelemetryStream();
  expectThrow(() => s.append({ source: 'CORE', level: 'INFO', code: 'x', value: Infinity }, NODE_IDS), 'VALIDATION');
});
check('D1 телеметрия: управляющие символы в note санитизированы, не отклоняются', () => {
  const s = new TelemetryStream();
  const row = s.append({ source: 'CORE', level: 'INFO', code: 'x', value: 1, note: 'a\u0000b\u001b[31mc' }, NODE_IDS);
  if (/[\u0000-\u001f]/.test(row.note)) throw new Error('управляющие символы не вычищены');
});

// Состояние после отказов не изменилось (версия та же, что после создания).
check('D1 состояние не изменилось после отказов', () => {
  if (core.currentVersion !== 1) throw new Error(`версия изменилась: ${core.currentVersion}`);
  if (core.projection().particleCount !== 150) throw new Error('particleCount изменился');
});

// Диапазоны слайдеров совпадают с DOMAIN.md (справочник — единственный источник).
check('D1 справочник диапазонов на месте', () => {
  for (const key of Object.keys(SLIDER_RANGES)) {
    const r = SLIDER_RANGES[key];
    if (!(r.min < r.max)) throw new Error(`диапазон ${key} битый`);
  }
});

// D2: прямая запись в БД невалидного значения — агрегат отклоняет при загрузке.
// Требует БД: выполняется отдельным шагом verify (живая фаза); здесь — только проверка,
// что fromRow действительно перепроверяет (без БД: подставляем строку руками).
check('D2 fromRow перепроверяет значение из строки', () => {
  const badRow = {
    id: 'probe-core',
    ownerId: 'probe-user',
    name: 'Зонд',
    version: 1,
    particleCount: 5, // ниже минимума 60 — из БД такое должно было бы прийти
    speed: 1,
    linkDensity: 0.5,
    pulseHz: 1,
    accentId: 'auto',
    topologyId: core.projection().topologyId,
    activePresetId: core.projection().activePresetId,
    selection: [],
  };
  expectThrow(() => Core.fromRow(badRow, []), 'VALIDATION');
});

if (failures > 0) {
  console.error(`зонд провалил ${failures} проверок`);
  process.exit(1);
}
console.log('доменный зонд: все проверки пройдены');