import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrowsOf, bestOf, groundDistance, imageAt, placeAt } from '../../../src/nav/ground.ts';
import { canWalk, correctPose, hiddenRadius, inPhoto, isConnected, isDriven, levelled, poseFeatures, withCarrier } from '../../../src/nav/pose.ts';
import { bearingBetween, metresBetween } from '../../../src/shared/local.ts';
import type { CameraModel, ImageNode, ImageStub, NavLink, PoseCorrection, ProviderNode } from '../../../src/types/index.ts';
import { place, secondsAfter, stub } from './world.ts';

const flat: CameraModel = { projection: 'perspective', width: 4000, height: 3000, hfov: 70, hfovSource: 'default' };

const node = (pose: Partial<ProviderNode['pose']> = {}, camera: CameraModel = { projection: 'equirectangular', width: 8000, height: 4000 }): ProviderNode & Pick<ImageNode, 'camera' | 'source'> => ({
  id: 'here',
  lngLat: place(0, 0),
  capturedAt: null,
  capturedAtBasis: 'unknown',
  camera,
  pose: {
    bearing: 90,
    bearingSource: 'travel',
    travelBearing: 90,
    mountOffset: 0,
    pitch: 3,
    roll: -2,
    cameraHeight: 2,
    cameraHeightSource: 'assumed',
    hiddenBelow: 0,
    hiddenBelowSource: 'assumed',
    grade: null,
    ...pose,
  },
  source: { key: 'here', width: 8000, height: 4000, levels: [] },
  sequence: { id: 'a' },
});

const imageOf = (pose?: Partial<ProviderNode['pose']>, camera?: CameraModel, corrections: PoseCorrection[] = []): ImageNode => correctPose(node(pose, camera), corrections);

const link = (id: string, x: number, y: number, kind: NavLink['kind'] = 'next'): NavLink => ({
  imageId: id,
  kind,
  bearing: bearingBetween(place(0, 0), place(x, y)),
  distance: Math.hypot(x, y),
  projection: 'equirectangular',
  capturedAt: null,
});

test('the tier follows the first rule that applies', () => {
  const tier = (pose: Partial<ProviderNode['pose']>, corrections?: PoseCorrection[]): string => imageOf(pose, undefined, corrections).pose.tier;
  assert.equal(tier({ bearing: null, grade: 'A' }), 'none');
  assert.deepEqual((['A', 'B', 'C', 'D'] as const).map((grade) => tier({ grade })), ['exact', 'exact', 'approximate', 'assumed']);
  assert.deepEqual((['measured', 'direct', 'travel', 'none'] as const).map((bearingSource) => tier({ bearingSource })), ['exact', 'approximate', 'assumed', 'none']);
  assert.equal(tier({ grade: 'D' }, [{ sequenceId: 'a', bearing: 10 }]), 'approximate');
  assert.equal(tier({ grade: 'A' }, [{ imageId: 'here', mountOffset: 10 }]), 'approximate');
  assert.equal(tier({ grade: 'D' }, [{ sequenceId: 'a', cameraHeight: 3 }]), 'assumed');
  assert.equal(tier({ grade: 'D' }, [{ sequenceId: 'b', bearing: 10 }, { imageId: 'there', bearing: 10 }]), 'assumed');
  assert.equal(tier({ bearing: null, bearingSource: 'none' }, [{ sequenceId: 'a', bearing: 10 }]), 'approximate');
  assert.equal(tier({ bearing: null, travelBearing: null }, [{ sequenceId: 'a', mountOffset: 10 }]), 'none');
});

test('corrections replace what they name', () => {
  const { pose } = imageOf({}, undefined, [{ sequenceId: 'a', mountOffset: 100, cameraHeight: 2.5, hiddenBelow: 40, pitch: 1, roll: 0 }]);
  assert.deepEqual(pose, {
    bearing: 350,
    bearingSource: 'travel',
    travelBearing: 90,
    mountOffset: 100,
    pitch: 1,
    roll: 0,
    cameraHeight: 2.5,
    cameraHeightSource: 'measured',
    hiddenBelow: 40,
    hiddenBelowSource: 'measured',
    grade: null,
    tier: 'approximate',
  });
  assert.equal(imageOf({}, undefined, [{ sequenceId: 'a', mountOffset: 100, bearing: 5 }]).pose.bearing, 5);
});

test('a correction of the image wins over one of its sequence, value by value', () => {
  const sequence: PoseCorrection = { sequenceId: 'a', bearing: 5, cameraHeight: 3 };
  assert.deepEqual(
    [imageOf({}, undefined, [{ imageId: 'here', bearing: 7 }, sequence]), imageOf({}, undefined, [sequence, { imageId: 'here', mountOffset: 20 }])].map(({ pose }) => [
      pose.bearing,
      pose.cameraHeight,
    ]),
    [
      [7, 3],
      [70, 3],
    ],
  );
});

test('a correction names its image by text or number, and an undefined value says nothing', () => {
  const numbered: ProviderNode = { ...node(), id: '5' };
  const bearing = (corrections: unknown[]): number | null => correctPose(numbered, corrections as PoseCorrection[]).pose.bearing;
  assert.equal(bearing([{ imageId: 5, bearing: 50 }]), 50);
  assert.equal(bearing([{ imageId: '5', bearing: 50 }]), 50);
  assert.equal(bearing([{ imageId: 6, bearing: 50 }]), 90);
  const { pose } = correctPose(numbered, [
    { sequenceId: 'a', bearing: 50, hiddenBelow: 12 },
    { imageId: '5', cameraHeight: 3, bearing: undefined, mountOffset: undefined, hiddenBelow: undefined } as unknown as PoseCorrection,
  ]);
  assert.deepEqual([pose.bearing, pose.cameraHeight, pose.hiddenBelow, pose.tier], [50, 3, 12, 'approximate']);
});

test('something counts as inside a flat photo up to 20 degrees beside it', () => {
  const photo = imageOf({}, flat);
  assert.deepEqual([90, 144, 146, 36, 34, 270].map((bearing) => inPhoto(photo, bearing)), [true, true, false, true, false, false]);
  assert.equal(inPhoto(imageOf(), 270), true);
});

test('the field of view of a flat photo decides whether the ground is found', () => {
  assert.deepEqual(poseFeatures(imageOf({ grade: 'A' }, flat)), { directions: true, ground: false });
  const measured = imageOf({ grade: 'C' }, flat, [{ sequenceId: 'a', hfov: 62 }]);
  assert.deepEqual(measured.camera, { ...flat, hfov: 62, hfovSource: 'measured' });
  assert.deepEqual(poseFeatures(measured), { directions: true, ground: true });
  assert.deepEqual(poseFeatures(imageOf({ bearing: null })), { directions: false, ground: false });
  assert.equal(imageOf({}, undefined, [{ sequenceId: 'a', hfov: 62 }]).camera.projection, 'equirectangular');
});

test('a stored tilt levels the horizon only where the pose is exact', () => {
  const tilt = (image: ImageNode, corrections: PoseCorrection[] = []): number[] => {
    const { pose } = levelled(image, corrections);
    return [pose.pitch, pose.roll];
  };
  assert.deepEqual(tilt(imageOf({ grade: 'A' })), [3, -2]);
  assert.deepEqual(tilt(imageOf({ grade: 'C' })), [0, 0]);
  const stated = [{ sequenceId: 'a', roll: 4 }];
  assert.deepEqual(tilt(imageOf({ grade: 'D' }, undefined, stated), stated), [0, 4]);
  assert.equal(imageOf({ grade: 'D' }).pose.pitch, 3);
});

test('the camera walks along short steps of one sequence', () => {
  const [here, blind, photo] = [imageOf(), imageOf({ bearing: null }), imageOf({}, flat)];
  assert.deepEqual([1, 1.5, 10, 25, 26].map((distance) => canWalk(here, here, distance)), [false, true, true, true, false]);
  assert.equal(canWalk(here, blind, 10), false);
  assert.equal(canWalk(here, photo, 10), false);
  assert.equal(canWalk(here, imageOf({ travelBearing: null }), 10), false);
});

test('a sequence is connected where no two frames are far apart', () => {
  const frames = [0, 10, 20, 85, 95].map((x, i) => stub(`f${i}`, x, 0));
  assert.equal(isConnected(frames, 'f0', 'f2'), true);
  assert.equal(isConnected(frames, 'f4', 'f3'), true);
  assert.equal(isConnected(frames, 'f3', 'f1'), false);
  assert.equal(isConnected(frames, 'f0', 'elsewhere'), false);
  assert.equal(isConnected([], 'f0', 'f1'), false);
});

const track = (count: number, step: (i: number) => [metres: number, seconds: number | null]): ImageStub[] => {
  let [x, time] = [0, 0];
  return Array.from({ length: count }, (_, i) => {
    const [metres, seconds] = step(i);
    x += metres;
    time += seconds ?? 0;
    return stub(`t${i}`, x, 0, { capturedAt: seconds === null ? null : secondsAfter(Math.floor(time)) });
  });
};

test('the speed of a sequence tells a vehicle from a person', () => {
  assert.equal(isDriven(track(60, () => [3, 0.4])), true);
  assert.equal(isDriven(track(60, () => [3, 2.6])), false);
  assert.equal(isDriven(track(60, () => [9, 1])), true);
  assert.equal(isDriven(track(60, () => [1.5, 1])), false);
  assert.equal(isDriven([]), null);
  assert.equal(isDriven(track(1, () => [3, 1])), null);
});

test('neither a stop nor a position that jumps changes the kind of a sequence', () => {
  assert.equal(isDriven(track(80, (i) => (i > 20 && i < 55 ? [0.1, 1] : [8, 1]))), true);
  assert.equal(isDriven(track(80, (i) => [i % 20 === 10 ? 60 : 1.2, 1])), false);
});

test('times that are only good to a minute do', () => {
  const coarse = (step: number, seconds: number): ImageStub[] =>
    track(60, () => [step, null]).map((frame, i) => ({ ...frame, capturedAt: secondsAfter(Math.floor((20 + i * seconds) / 60) * 60) }));
  assert.equal(isDriven(coarse(9, 2)), true);
  assert.equal(isDriven(coarse(6, 4)), false);
});

test('without times the usual step between two frames decides', () => {
  assert.equal(isDriven(track(20, () => [5, null])), true);
  assert.equal(isDriven(track(20, () => [3, null])), true);
  assert.equal(isDriven(track(20, () => [1, null])), false);
  assert.equal(isDriven(track(5, () => [3, 0.1])), true);
});

test('what the carrier hides is estimated where nobody has measured it', () => {
  const radius = (camera: CameraModel | undefined, driven: boolean | null, pose: Partial<ProviderNode['pose']> = {}): [number, string] => {
    const { cameraHeight, hiddenBelow, hiddenBelowSource } = withCarrier(imageOf(pose, camera), driven).pose;
    return [hiddenBelow && Math.round((cameraHeight / Math.tan((hiddenBelow * Math.PI) / 180)) * 100) / 100, hiddenBelowSource];
  };
  const known = { ...flat, hfovSource: 'measured' } as const;
  assert.deepEqual([radius(undefined, true), radius(known, true), radius(undefined, false), radius(flat, false)], [
    [9, 'assumed'],
    [4, 'assumed'],
    [1.5, 'assumed'],
    [1.5, 'assumed'],
  ]);
  assert.deepEqual(radius(undefined, null), [0, 'assumed']);
  assert.deepEqual([radius(flat, true), radius({ ...flat, hfovSource: 'stored' }, true)], [[6.23, 'assumed'], [6.23, 'assumed']]);
  assert.deepEqual(radius({ ...flat, hfov: 110 }, true), [4, 'assumed']);
  assert.deepEqual(radius(undefined, true, { hiddenBelowSource: 'measured' }), [0, 'measured']);
  assert.deepEqual(radius(undefined, true, { hiddenBelow: 45, hiddenBelowSource: 'measured' }), [2, 'measured']);
  assert.equal(hiddenRadius(withCarrier(imageOf(), true).pose), 0);
});

test('an arrow leads to the image of its pass that is nearest to its place', () => {
  const path = Array.from({ length: 12 }, (_, i) => stub(`p${i}`, 3 + i * 3, 0));
  const side = Array.from({ length: 6 }, (_, i) => stub(`q${i}`, 2 + i, 4 + i * 4, { sequenceId: 'b' }));
  const links = [link('p0', 3, 0), link('back', -3, 0, 'prev'), { ...link('q0', 2, 4, 'branch'), sequenceId: 'b' }, link('lone', 0, -8, 'branch')];
  const arrows = arrowsOf(imageOf(), links, 12, () => [...path, ...side]);
  assert.deepEqual(
    arrows.map(({ id, kind, distance, reach }) => [id, kind, distance, Math.round(reach)]),
    [
      ['p3', 'next', 12, 12],
      ['back', 'prev', 12, 3],
      ['q2', 'branch', 12, 13],
      ['lone', 'branch', 12, 8],
    ],
  );
  assert.deepEqual(arrows.map(({ bearing }) => bearing), links.map(({ bearing }) => bearing));
  assert.deepEqual(arrowsOf(imageOf(), links, 12, () => []).map(({ id }) => id), ['p0', 'back', 'q0', 'lone']);
});

test('on the pad an arrow leads to the target of its link, and has no place', () => {
  const [arrow] = arrowsOf(imageOf(), [link('p0', 3, 0)], undefined, () => [stub('p3', 12, 0)]);
  assert.deepEqual([arrow!.id, arrow!.distance, Math.round(arrow!.reach)], ['p0', undefined, 3]);
});

test('a flat photo has arrows where it looks, whoever knows its field of view', () => {
  const links = [link('ahead', 10, 0), link('edge', 10, 13), link('behind', -10, 0, 'prev')];
  for (const camera of [flat, { ...flat, hfovSource: 'measured' } as const]) {
    assert.deepEqual(arrowsOf(imageOf({}, camera), links, 8, () => []).map(({ id, distance }) => [id, distance]), [
      ['ahead', 8],
      ['edge', 8],
    ]);
  }
  assert.deepEqual(arrowsOf(imageOf({ bearing: null }), links, 8, () => []), []);
});

test('a look meets the ground where the height of the camera puts it', () => {
  const pitch = (distance: number): number => (-Math.atan(2 / distance) * 180) / Math.PI;
  const reach = (image: ImageNode, distance: number): number | null => {
    const found = groundDistance(image, pitch(distance));
    return found && Math.round(found * 1000) / 1000;
  };
  assert.deepEqual([1, 20, 31, 300].map((distance) => reach(imageOf(), distance)), [1, 20, 31, 300]);
  assert.deepEqual([0, 5, 90].map((up) => groundDistance(imageOf(), up)), [null, null, null]);
  assert.ok(groundDistance(imageOf(), -90)! < 1e-9);
  assert.deepEqual([7, 8].map((distance) => reach(imageOf({ hiddenBelow: 15, hiddenBelowSource: 'measured' }), distance)), [null, 8]);
  assert.equal(reach(imageOf({ hiddenBelow: 15 }), 7), 7);
  assert.equal(reach(imageOf({}, flat), 20), null);
  assert.equal(reach(imageOf({}, { ...flat, hfovSource: 'table' }), 20), 20);
  assert.equal(reach(imageOf({ bearing: null }), 20), null);
  const spot = placeAt(imageOf(), 45, 20);
  assert.ok(Math.abs(metresBetween(place(0, 0), spot) - 20) < 0.01);
  assert.ok(Math.abs(bearingBetween(place(0, 0), spot) - 45) < 0.01);
});

test('a place goes to its own sequence, then to the passes ahead, then to anybody', () => {
  const spot = place(20, 0);
  const own = stub('own', 29, 0);
  const pass = stub('pass', 20, 8, { sequenceId: 'b' });
  const lead = stub('lead', 20, -7, { sequenceId: null });
  const other = stub('other', 20, 1, { sequenceId: 'c' });
  const loose = stub('loose', 20, 0.5, { sequenceId: null });
  const chosen = (stubs: ImageStub[], from = imageOf(), at = spot): string | null =>
    imageAt(from, at, stubs, [link('lead', 20, -7, 'branch')], new Set(['b', null]))?.id ?? null;
  assert.equal(chosen([other, loose, pass, lead, own]), 'own');
  assert.equal(chosen([other, loose, pass, lead]), 'lead');
  assert.equal(chosen([other, loose, pass]), 'pass');
  assert.equal(chosen([other, loose]), 'loose');
  assert.equal(chosen([stub('far', 30.2, 0)]), null);
  assert.equal(chosen([stub('here', 18, 0)]), null);
  assert.equal(chosen([stub('beyond', 11, 0)], imageOf(), place(5, 0)), null);
  assert.equal(chosen([stub('closer', 9, 0)], imageOf(), place(5, 0)), 'closer');
  assert.equal(chosen([other, stub('d', 20, 3, { sequenceId: 'c' })]), 'other');
});

test('the best image is 360 degrees, then new, then near', () => {
  const near = stub('near', 1, 0, { projection: 'perspective', capturedAt: secondsAfter(9) });
  const old = stub('old', 2, 0, { capturedAt: secondsAfter(1) });
  const undated = stub('undated', 3, 0);
  const fresh = stub('fresh', 4, 0, { capturedAt: secondsAfter(5) });
  const twin = stub('twin', 5, 0, { capturedAt: secondsAfter(5) });
  assert.equal(bestOf([near, undated, old, fresh, twin]), fresh);
  assert.equal(bestOf([near, undated]), undated);
  assert.equal(bestOf([]), null);
});
