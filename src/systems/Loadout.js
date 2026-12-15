export const SHIPS = {
  eclipse: {
    name: 'Eclipse', price: 0, hull: 100, shield: 100, agility: 1, paint: 0xdfe4ea,
    ability: 'Time distortion', duration: 4, cooldown: 24,
    description: 'Slow the world to 40% speed while you steer and fire at full speed.',
  },
  phantom: {
    name: 'Phantom', price: 2_500_000, hull: 80, shield: 80, agility: 1.2, paint: 0x8398db,
    ability: 'Cloak', duration: 5, cooldown: 20,
    description: 'Vanish from targeting sensors and slip through enemy projectiles. Obstacles still hit.',
  },
  vanguard: {
    name: 'Vanguard', price: 5_000_000, hull: 130, shield: 125, agility: 0.88, paint: 0xffb266,
    ability: 'Reinforced shield', duration: 6, cooldown: 26,
    description: 'Block all damage with a second shield that uses no charge.',
  },
};

export const UPGRADES = {
  engines: ['Engines', '+8% steering, response and boost thrust'],
  shield: ['Shield', '+20 capacity and +1 charge/sec'],
  efficiency: ['Efficiency', '−10% boost and laser energy cost'],
  hull: ['Hull plating', '+20 maximum hull'],
  ability: ['Ability', '−3s cooldown'],
};

export const POINTS_PER_CREDIT = 500;
export const COSTS = [2, 3, 4];

export class Loadout {
  constructor() {
    this.id = 'eclipse';
    this.reset();
  }

  reset() {
    this.ranks = Object.fromEntries(Object.keys(UPGRADES).map(key => [key, 0]));
    this.spent = 0;
  }

  get ship() {
    return SHIPS[this.id];
  }

  get hull() {
    return this.ship.hull + this.ranks.hull * 20;
  }

  get shield() {
    return this.ship.shield + this.ranks.shield * 20;
  }

  get agility() {
    return this.ship.agility * this.engineMultiplier;
  }

  get engineMultiplier() {
    return 1 + this.ranks.engines * 0.08;
  }

  get cooldown() {
    return this.ship.cooldown - this.ranks.ability * 3;
  }

  // Checkpoint retries restore the score, so replayed points cannot earn extra credits.
  credits(score) {
    return Math.floor(score / POINTS_PER_CREDIT) - this.spent;
  }

  buy(key, score) {
    const cost = COSTS[this.ranks[key]];
    if (!cost || cost > this.credits(score)) return false;
    this.spent += cost;
    this.ranks[key]++;
    return true;
  }
}
