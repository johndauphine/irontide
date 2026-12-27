// Fetches the Poly Haven originals that tools/sharpen.gd packs for the High and Ultra presets: about 1.5 GB of JPGs
// into desktop/.tools/originals, which Git ignores. Files that are already there are kept. All of them are CC0.
// The assets are the ones that tools/level_kit.py and tools/level_textures.py put into the browser's level.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AT_ONCE = 6;
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '.tools', 'originals');
/** Tiling surfaces and facade kits come at 4K, props at 2K. */
const surfaces = `white_plaster_02 wall_bricks_plaster green_metal_rust rust_coarse_01 dirty_concrete concrete_wall_006 bitumen
  worn_corrugated_iron old_planks_02 metal_plate asphalt_02 asphalt_04 concrete_floor_damaged_01 concrete_pavement
  brown_mud_rocks_01 stony_dirt_path`.split(/\s+/);
const kits = ['modular_factory_facade', 'modular_urban_apartments_facade'];
const props = `Barrel_01 Barrel_02 barrel_03 concrete_road_barrier concrete_road_barrier_02 wooden_military_crate
  old_military_crate wooden_crate_01 wooden_crate_02 cardboard_box_01 cement_bag industrial_pastic_container
  plastic_container metal_jerrycan metal_jerrycan_green plastic_jerrycan metal_trash_can propane_tank
  small_lpg_tank trashbag plastic_crate_01 plastic_crate_03 can_rusted oil_tin plastic_bottle_gallon old_tyre
  rusted_wheel_rim_01 covered_car utility_box_01 utility_box_02 power_box_01 exterior_aircon_unit
  portable_generator korean_fire_extinguisher_01 fire_hydrant barrel_stove hand_truck industrial_storage_cart
  metal_office_desk metal_stool_01 steel_frame_shelves_03 steel_frame_shelves_02 worn_metal_rack tool_cart
  plastic_monobloc_chair_01 outdoor_table_chair_set_01 wooden_picnic_table painted_wooden_bench sofa_02
  Television_01 korean_public_payphone_01 ladder_sectioned_01 wooden_ladder rusted_spade_01 sledgehammer_01
  plastic_broom metal_tool_chest metal_toolbox old_military_compressor portable_welding_cart old_drill_press
  bench_vice_01 hanging_industrial_lamp caged_hanging_light industrial_wall_lamp security_light security_camera_01
  street_lamp_02 street_lamp_01 flood_lights modular_electricity_poles modular_airduct_circular_01
  modular_airduct_rectangular_01 modular_metal_gutter overhead_crane rollershutter_window_01
  rollershutter_window_02 rollershutter_door modular_fire_escape modular_chainlink_fence large_iron_gate
  grass_medium_01 grass_medium_02 nettle_plant weed_plant_02 dandelion_01 wild_rooibos_bush searsia_lucida
  potted_plant_02 planter_box_01 dry_branches_medium_01 modular_industrial_pipes_01`.split(/\s+/);

async function request(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'texture-fetch/1.0' } });
      if (!response.ok) throw Error(response.status + ' ' + url);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise(resolve => setTimeout(resolve, attempt * 2000));
    }
  }
}

/** Run `work` on every item, a few at a time. */
async function each(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

const files = [];
await each([...surfaces, ...kits, ...props], async asset => {
  const listing = JSON.parse(await request('https://api.polyhaven.com/files/' + asset));
  const wanted = surfaces.includes(asset)
    ? ['Diffuse', 'nor_gl', 'arm', 'Displacement'].map(map => listing[map]['4k'].jpg)
    : Object.entries(listing.gltf[kits.includes(asset) ? '4k' : '2k'].gltf.include)
      .filter(([path]) => path.toLowerCase().endsWith('.jpg')).map(([, file]) => file);
  for (const file of wanted) files.push({ ...file, path: join(root, asset, basename(new URL(file.url).pathname)) });
});

let fetched = 0;
await each(files, async file => {
  if (existsSync(file.path) && statSync(file.path).size === file.size) return;
  if (new URL(file.url).hostname !== 'dl.polyhaven.org') throw Error('Unexpected address: ' + file.url);
  const data = await request(file.url);
  if (createHash('md5').update(data).digest('hex') !== file.md5) throw Error('Damaged download: ' + file.url);
  mkdirSync(dirname(file.path), { recursive: true });
  writeFileSync(file.path, data);
  fetched++;
});
console.log('Originals:', files.length, 'files from', readdirSync(root).length, 'assets,', fetched, 'fetched now');
