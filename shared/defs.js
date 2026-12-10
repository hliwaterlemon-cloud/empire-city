// Game definitions shared by server and client.
export const GAME_NAME = 'EMPIRE CITY';
export const MAX_PLAYERS = 8;
export const DAY_LENGTH = 1440;      // real seconds per in-game day (24 min)
export const START_MONEY = 2500;
export const SNAP_RATE = 15;         // server snapshots per second
export const CLIENT_RATE = 20;       // client state updates per second
export const INTEREST_RADIUS = 420;

// cls: car | bike | heli | boat
export const VEHICLES = {
  sedan:     { name: 'Brougham Sedan', cls: 'car',  body: 'sedan',  len: 4.9, wid: 1.9, hgt: 1.45, mass: 1500, maxSpeed: 46, accel: 7.5,  brake: 11, grip: 1.05, steer: 0.62, hp: 800,  drive: 'rwd', price: 6000 },
  taxi:      { name: 'Yellow Cab',     cls: 'car',  body: 'sedan',  len: 4.9, wid: 1.9, hgt: 1.45, mass: 1550, maxSpeed: 44, accel: 7.0,  brake: 11, grip: 1.0,  steer: 0.62, hp: 850,  drive: 'rwd', price: 0 },
  suv:       { name: 'Granger SUV',    cls: 'car',  body: 'suv',    len: 5.0, wid: 2.0, hgt: 1.8,  mass: 2200, maxSpeed: 44, accel: 6.8,  brake: 10, grip: 0.95, steer: 0.58, hp: 1100, drive: 'awd', price: 12000 },
  muscle:    { name: 'Stallion SS',    cls: 'car',  body: 'muscle', len: 4.8, wid: 1.95,hgt: 1.3,  mass: 1600, maxSpeed: 64, accel: 11.0, brake: 12, grip: 0.92, steer: 0.6,  hp: 900,  drive: 'rwd', price: 15000 },
  sports:    { name: 'Vortex GT',      cls: 'car',  body: 'sports', len: 4.5, wid: 1.95,hgt: 1.22, mass: 1350, maxSpeed: 72, accel: 12.5, brake: 14, grip: 1.3,  steer: 0.6,  hp: 750,  drive: 'awd', price: 25000 },
  super:     { name: 'Zentaur R',      cls: 'car',  body: 'super',  len: 4.6, wid: 2.05,hgt: 1.12, mass: 1300, maxSpeed: 88, accel: 15.5, brake: 16, grip: 1.45, steer: 0.58, hp: 700,  drive: 'awd', price: 90000 },
  truck:     { name: 'Mule Box Truck', cls: 'car',  body: 'truck',  len: 7.4, wid: 2.4, hgt: 3.2,  mass: 6000, maxSpeed: 33, accel: 4.5,  brake: 8,  grip: 0.85, steer: 0.55, hp: 1600, drive: 'rwd', price: 9000 },
  police:    { name: 'Police Cruiser', cls: 'car',  body: 'sedan',  len: 4.9, wid: 1.95,hgt: 1.5,  mass: 1700, maxSpeed: 62, accel: 10.5, brake: 13, grip: 1.15, steer: 0.62, hp: 1100, drive: 'rwd', price: 0 },
  bike:      { name: 'Ronin 600',      cls: 'bike', body: 'bike',   len: 2.1, wid: 0.8, hgt: 1.2,  mass: 220,  maxSpeed: 62, accel: 12.0, brake: 12, grip: 1.25, steer: 0.5,  hp: 450,  drive: 'rwd', price: 8000 },
  sportbike: { name: 'Ronin 1000RR',   cls: 'bike', body: 'bike',   len: 2.1, wid: 0.8, hgt: 1.2,  mass: 200,  maxSpeed: 82, accel: 16.0, brake: 14, grip: 1.35, steer: 0.48, hp: 420,  drive: 'rwd', price: 18000 },
  heli:      { name: 'Skylark H-7',    cls: 'heli', body: 'heli',   len: 11,  wid: 2.6, hgt: 3.4,  mass: 2400, maxSpeed: 72, accel: 9,    brake: 0,  grip: 0,    steer: 0,    hp: 1000, drive: '',    price: 150000 },
  policeheli:{ name: 'Police Heli',    cls: 'heli', body: 'heli',   len: 11,  wid: 2.6, hgt: 3.4,  mass: 2400, maxSpeed: 60, accel: 9,    brake: 0,  grip: 0,    steer: 0,    hp: 1400, drive: '',    price: 0 },
  speedboat: { name: 'Riviera 42',     cls: 'boat', body: 'boat',   len: 8.5, wid: 2.7, hgt: 1.6,  mass: 2500, maxSpeed: 46, accel: 8.5,  brake: 6,  grip: 0.35, steer: 0.5,  hp: 900,  drive: '',    price: 40000 },
};

export const BUYABLE_VEHICLES = ['sedan', 'suv', 'truck', 'muscle', 'bike', 'sportbike', 'sports', 'super', 'speedboat', 'heli'];

export const CAR_COLORS = [
  0xb8bcc2, 0x15171a, 0xf2f2f0, 0x8a1d1d, 0x1d3a8a, 0x2f4f3a, 0x5a5f66, 0x6b4a2a,
  0xc79b2b, 0x3c1f5c, 0x1e6f80, 0xd4541c, 0x0d2238, 0x9aa3a8, 0x7a0f2a, 0x2a2a2e,
];

// slot order = number keys 1..7
export const WEAPONS = {
  fist:    { slot: 0, name: 'Fists',          dmg: 12, rpm: 110, mag: 0,  auto: false, spread: 0,     pellets: 1, range: 1.8, reload: 0,   price: 0,     ammoPrice: 0,   ammoPack: 0 },
  pistol:  { slot: 1, name: 'Combat Pistol',  dmg: 24, rpm: 320, mag: 12, auto: false, spread: 0.010, pellets: 1, range: 120, reload: 1.3, price: 0,     ammoPrice: 60,  ammoPack: 48 },
  smg:     { slot: 2, name: 'Micro SMG',      dmg: 15, rpm: 800, mag: 30, auto: true,  spread: 0.030, pellets: 1, range: 90,  reload: 1.8, price: 1500,  ammoPrice: 120, ammoPack: 120 },
  shotgun: { slot: 3, name: 'Pump Shotgun',   dmg: 11, rpm: 70,  mag: 8,  auto: false, spread: 0.075, pellets: 9, range: 45,  reload: 2.6, price: 2500,  ammoPrice: 120, ammoPack: 32 },
  rifle:   { slot: 4, name: 'Carbine Rifle',  dmg: 30, rpm: 620, mag: 30, auto: true,  spread: 0.014, pellets: 1, range: 220, reload: 2.1, price: 5000,  ammoPrice: 200, ammoPack: 120 },
  sniper:  { slot: 5, name: 'Heavy Sniper',   dmg: 120,rpm: 45,  mag: 6,  auto: false, spread: 0.0,   pellets: 1, range: 600, reload: 3.0, price: 8000,  ammoPrice: 300, ammoPack: 24 },
  rpg:     { slot: 6, name: 'Rocket Launcher',dmg: 400,rpm: 40,  mag: 1,  auto: false, spread: 0.0,   pellets: 1, range: 400, reload: 2.8, price: 25000, ammoPrice: 1200,ammoPack: 4, explosive: true },
};
export const WEAPON_ORDER = ['fist', 'pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'rpg'];

export const ARMOR_PRICE = 500;
export const HEAL_PRICE = 150;
export const REPAIR_PRICE = 300;
export const DEATH_FEE = 500;
export const BUSTED_FEE = 800;

export const MISSIONS = {
  courier:  { name: 'Courier Run',      desc: 'Pick up a package and deliver it across town before time runs out.', needs: null },
  delivery: { name: 'Hot Car Delivery', desc: 'Steal the marked car and drop it at the docks without wrecking it.', needs: null },
  hit:      { name: 'Contract Hit',     desc: 'Find and eliminate the marked target. They will run.', needs: null },
  race:     { name: 'Street Race',      desc: 'Hit every checkpoint in a land vehicle before the clock runs out.', needs: 'land' },
  heli:     { name: 'Skyline Tour',     desc: 'Fly a helicopter through rooftop checkpoints.', needs: 'heli' },
  boat:     { name: 'Harbor Run',       desc: 'Run contraband by boat around the island.', needs: 'boat' },
};

export function newProfile(name, color) {
  return {
    name: String(name || 'Player').slice(0, 16),
    color: color ?? 0x2b6cff,
    money: START_MONEY,
    armor: 0,
    weapons: { fist: 0, pistol: 60 },
    owned: [],
    stats: { kills: 0, deaths: 0, missions: 0, copsKilled: 0, earned: 0 },
    created: Date.now(),
  };
}
