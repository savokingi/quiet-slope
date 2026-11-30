export const RIDER_OUTFITS = Object.freeze([
  Object.freeze({
    id: 'classic',
    name: 'Следопыт',
    description: 'Шлем, техничная куртка и компактный рюкзак',
    requirement: 'Доступен сразу',
  }),
  Object.freeze({
    id: 'park',
    name: 'Парк',
    description: 'Шапка с помпоном, свободная куртка и твинтип',
    requirement: 'Выполни 3 задания',
  }),
  Object.freeze({
    id: 'alpine',
    name: 'Альпинист',
    description: 'Шлем с камерой, верёвка и направленный нос доски',
    requirement: 'Проедь 400 м за один заезд',
  }),
  Object.freeze({
    id: 'north',
    name: 'Север',
    description: 'Тёплый капюшон, шарф и зимние краги',
    requirement: 'Приземли двойное сальто или сложнее',
  }),
]);

const rideTiers = [
  [
    [['distance', 'Проедь 80 м', 80]],
    [['manual', 'Засчитай мануал', 1], ['grab', 'Засчитай грэб', 1]],
    [['cleanLandings', 'Чисто приземлись 2 раза', 2]],
  ],
  [
    [['distance', 'Проедь 140 м', 140], ['distance', 'Проедь 180 м', 180]],
    [['manual', 'Засчитай 2 мануала', 2], ['grab', 'Засчитай 2 грэба', 2],
      ['grind', 'Засчитай бордслайд', 1], ['flip', 'Засчитай сальто', 1]],
    [['cleanLandings', 'Чисто приземлись 3 раза', 3],
      ['chain', 'Свяжи 3 трюка подряд', 3], ['landings', 'Приземлись 4 раза', 4]],
  ],
  [
    [['distance', 'Проедь 240 м', 240], ['distance', 'Проедь 300 м', 300]],
    [['manual', 'Засчитай 3 мануала', 3], ['grab', 'Засчитай 3 грэба', 3],
      ['grind', 'Засчитай 2 бордслайда', 2], ['flip', 'Засчитай 2 сальто', 2]],
    [['cleanLandings', 'Чисто приземлись 4 раза', 4],
      ['chain', 'Свяжи 4 трюка подряд', 4], ['landings', 'Приземлись 6 раз', 6]],
  ],
];

const awardedQualities = new Set(['clean', 'normal', 'hard']);
const multiFlip = /^(?:Двойное|Тройное|Четверное|\d+-кратное) (?:переднее|заднее) сальто$/;
const singleFlip = /^(?:Переднее|Заднее) сальто$/;

function nonnegativeInteger(value) {
  return Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value))) : 0;
}

function rideSeed(seed, profile, tier, category) {
  let hash = 2166136261;
  for (const character of `${seed}:${profile}:${tier}:${category}`) {
    hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  }
  // Mix the low bits too, since some categories have a power-of-two size.
  return (hash ^ (hash >>> 16)) >>> 0;
}

export class RideProgression {
  constructor(saved = {}) {
    const data = saved && typeof saved === 'object' ? saved : {};
    this._stats = {
      completedCount: nonnegativeInteger(data.completedCount),
      bestDistance: Math.max(nonnegativeInteger(data.bestDistance), nonnegativeInteger(data.distance)),
      bestScore: Math.max(nonnegativeInteger(data.bestScore), nonnegativeInteger(data.score)),
      landedMultiFlip: data.landedMultiFlip === true,
      equipped: 'classic',
    };
    this._missions = [];
    this.equip(data.equipped);
  }

  get snapshot() { return { ...this._stats }; }
  get equipped() { return this._stats.equipped; }
  get completedCount() { return this._stats.completedCount; }
  get missions() { return this._missions.map(mission => ({ ...mission })); }

  isUnlocked(id) {
    switch (id) {
      case 'classic': return true;
      case 'park': return this.completedCount >= 3;
      case 'alpine': return this._stats.bestDistance >= 400;
      case 'north': return this._stats.landedMultiFlip;
      default: return false;
    }
  }

  equip(id) {
    if (!this.isUnlocked(id)) return false;
    this._stats.equipped = id;
    return true;
  }

  startRide({ seed = 0, profile = 'forest' } = {}) {
    const tier = this.completedCount >= 9 ? 2 : this.completedCount >= 3 ? 1 : 0;
    this._missions = rideTiers[tier].map((choices, category) => {
      const [id, title, goal] = choices[rideSeed(seed, profile, tier, category) % choices.length];
      return { id, title, goal, progress: 0, complete: false };
    });
    this._ride = { distance: 0, manual: 0, grab: 0, grind: 0, flip: 0, landings: 0, cleanLandings: 0, chain: 0 };
  }

  update({ distance, score, events = [], chain } = {}) {
    const ride = this._ride;
    if (!ride) return [];

    const locked = RIDER_OUTFITS.filter(outfit => !this.isUnlocked(outfit.id));
    const notices = [];
    ride.distance = Math.max(ride.distance, nonnegativeInteger(distance));
    ride.chain = Math.max(ride.chain, nonnegativeInteger(chain?.count));
    this._stats.bestDistance = Math.max(this._stats.bestDistance, ride.distance);
    this._stats.bestScore = Math.max(this._stats.bestScore, nonnegativeInteger(score));

    for (const event of events) {
      if (event.type === 'land') ride.landings++;
      if (event.type !== 'trick' || event.pending || !awardedQualities.has(event.quality)) continue;
      ride.chain = Math.max(ride.chain, nonnegativeInteger(event.chain));
      let airborne = false;
      for (const { label } of event.items ?? []) {
        if (label === 'Мануал на хвосте') {
          ride.manual++;
        } else if (label === 'Бордслайд по бревну' || label === 'Бордслайд по камню') {
          ride.grind++;
        } else if (label === 'Грэб') {
          ride.grab++;
          airborne = true;
        } else if (multiFlip.test(label)) {
          ride.flip++;
          airborne = true;
          this._stats.landedMultiFlip = true;
        } else if (singleFlip.test(label)) {
          ride.flip++;
          airborne = true;
        } else if (label === 'Полёт') {
          airborne = true;
        }
      }
      if (airborne && event.quality === 'clean') ride.cleanLandings++;
    }

    for (const mission of this._missions) {
      if (mission.complete) continue;
      mission.progress = Math.min(mission.goal, ride[mission.id]);
      if (mission.progress < mission.goal) continue;
      mission.complete = true;
      this._stats.completedCount = Math.min(Number.MAX_SAFE_INTEGER, this.completedCount + 1);
      notices.push({ type: 'mission-complete', mission: { ...mission } });
    }

    for (const outfit of locked) {
      if (this.isUnlocked(outfit.id)) notices.push({ type: 'outfit-unlocked', outfit });
    }
    return notices;
  }
}
