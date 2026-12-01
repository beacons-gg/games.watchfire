// Where the DM lights fires: places whose names are fun to have a fire at. Each is a town in the
// game's own city list (packages/core/data/cities.json), at that town's coordinates, so the label
// the game gives the fire is the town in its name. The tests check every one.
//
// Left out on purpose: towns known for deadly real fires (Paradise, California; Gatlinburg).

export interface Place {
  /** A stable key, kept in the DM's state: don't rename one that's been used. */
  key: string;
  /** The fire's name, as players see it (48 characters at most, like a player's). */
  name: string;
  /** The town, as the game's city list names it. */
  town: string;
  lat: number;
  lng: number;
}

export const PLACES: readonly Place[] = [
  // North America
  { key: "smokey-point", name: "Smokey Point Watch", town: "Smokey Point", lat: 48.1523, lng: -122.1826 },
  { key: "burns", name: "Burns Night", town: "Burns", lat: 43.5863, lng: -119.0541 },
  { key: "burns-lake", name: "Burns Lake Blaze", town: "Burns Lake", lat: 54.2297, lng: -125.7608 },
  { key: "sparks", name: "Where Sparks Fly", town: "Sparks", lat: 39.5349, lng: -119.7527 },
  { key: "truth-or-consequences", name: "Truth or Consequences Campfire", town: "Truth or Consequences", lat: 33.1284, lng: -107.2528 },
  { key: "toast", name: "Lightly Toasted", town: "Toast", lat: 36.5004, lng: -80.6264 },
  { key: "frostproof", name: "Frostproof Fireside", town: "Frostproof", lat: 27.7459, lng: -81.5306 },
  { key: "snowflake", name: "A Fire for Snowflake", town: "Snowflake", lat: 34.5134, lng: -110.0784 },
  { key: "santa-claus", name: "Santa's Chimney", town: "Santa Claus", lat: 38.1201, lng: -86.9142 },
  { key: "north-pole", name: "North Pole Lantern", town: "North Pole", lat: 64.7511, lng: -147.3494 },
  { key: "firebaugh", name: "Firebaugh Firepit", town: "Firebaugh", lat: 36.8588, lng: -120.456 },
  { key: "firestone", name: "Firestone Fire", town: "Firestone", lat: 40.1125, lng: -104.9366 },
  { key: "volcano", name: "A Small Fire at Volcano", town: "Volcano", lat: 19.4428, lng: -155.234 },
  { key: "lumberton", name: "The Lumberton Log Pile", town: "Lumberton", lat: 34.6183, lng: -79.0105 },
  { key: "hot-springs", name: "Hot Springs Hot Spot", town: "Hot Springs", lat: 34.5037, lng: -93.0552 },
  { key: "smoke-rise", name: "Where There's Smoke Rise", town: "Smoke Rise", lat: 33.8918, lng: -86.8203 },
  { key: "hellertown", name: "Hellertown Hearth", town: "Hellertown", lat: 40.5795, lng: -75.3407 },
  { key: "devils-lake", name: "Devils Lake Campfire", town: "Devils Lake", lat: 48.1128, lng: -98.8651 },
  { key: "smoky-lake", name: "Smoky Lake Smoke Signal", town: "Smoky Lake", lat: 54.1169, lng: -112.4686 },
  { key: "sulphur", name: "Struck a Match in Sulphur", town: "Sulphur", lat: 30.2366, lng: -93.3774 },
  { key: "coldwater", name: "Coldwater Warm-Up", town: "Coldwater", lat: 41.9403, lng: -85.0005 },
  { key: "cool", name: "A Cool Fire", town: "Cool", lat: 38.8872, lng: -121.0147 },
  { key: "kettle-falls", name: "Kettle's On", town: "Kettle Falls", lat: 48.6107, lng: -118.0558 },
  { key: "frostburg", name: "The Frostburg Thaw", town: "Frostburg", lat: 39.6581, lng: -78.9284 },
  { key: "winterset", name: "Winterset Fireside", town: "Winterset", lat: 41.3308, lng: -94.0138 },
  { key: "fogo", name: "Fogo Island Fire", town: "Fogo Island", lat: 49.7165, lng: -54.1698 },
  { key: "embrun-on", name: "Embrun Embers", town: "Embrun", lat: 45.2757, lng: -75.2727 },
  // Europe
  { key: "hell", name: "The Fires of Hell", town: "Hell", lat: 63.4458, lng: 10.9009 },
  { key: "burnley", name: "Burnley Beacon", town: "Burnley", lat: 53.8, lng: -2.2333 },
  { key: "cinderford", name: "Cinderford Hearth", town: "Cinderford", lat: 51.8242, lng: -2.4987 },
  { key: "burntisland", name: "Burntisland, Again", town: "Burntisland", lat: 56.0587, lng: -3.2366 },
  { key: "ash", name: "Ashes to Ash", town: "Ash", lat: 51.2788, lng: 1.2797 },
  { key: "coalville", name: "Coalville Coals", town: "Coalville", lat: 52.7225, lng: -1.3702 },
  { key: "saint-blazey", name: "Saint Blazey's Blaze", town: "Saint Blazey", lat: 50.3633, lng: -4.7189 },
  { key: "llanfair", name: "The Fire with the Long Name", town: "Llanfairpwllgwyngyll", lat: 53.2214, lng: -4.2033 },
  { key: "chilly", name: "A Fire for Chilly Nights", town: "Chilly", lat: 45.9919, lng: 5.9548 },
  { key: "embrun-fr", name: "Embers of Embrun", town: "Embrun", lat: 44.5639, lng: 6.4953 },
  { key: "hot", name: "Hot, Albania", town: "Hot", lat: 42.3619, lng: 19.4442 },
  // Elsewhere
  { key: "hell-cayman", name: "Hell's Front Porch", town: "Hell", lat: 19.3801, lng: -81.4069 },
  { key: "batman", name: "The Batman Signal", town: "Batman", lat: 37.8874, lng: 41.1322 },
  { key: "ushuaia", name: "Tierra del Fuego", town: "Ushuaia", lat: -54.8108, lng: -68.3159 },
  { key: "bright", name: "Burning Bright", town: "Bright", lat: -36.73, lng: 146.9598 },
  { key: "warmbad", name: "Warmbad Fire", town: "Warmbad", lat: -28.4461, lng: 18.7357 },
];

/** Fires the DM lights are placed within this many metres of the town, so the label stays the town. */
export const PLACE_SPREAD_METERS = 300;
