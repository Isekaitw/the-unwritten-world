#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const assert = require("node:assert/strict");

const rendererSource = fs.readFileSync("js/scene-render.js", "utf8").replace(/\bexport\s+/g, "");
const renderer = new Function(rendererSource + "\nreturn { createPathGeometry, flattenPathGeometry, pathGeometryToCollisionPolygons, buildWall, drawWall, drawGate, drawTerrainRegion };")();
const scene = JSON.parse(fs.readFileSync("data/scenes/test-coast-ruins.json", "utf8"));
const regions = scene.chunks.flatMap((chunk) => chunk.terrainRegions);
const obstacles = scene.chunks.flatMap((chunk) => chunk.obstacles);

function area(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum / 2);
}
function inside(point, points) {
  let result = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}
const beach = regions.find((region) => region.id === "test-natural-sand-beach");
const water = regions.find((region) => region.id === "test-natural-coast-water");
assert.ok(beach && water, "T3 beach and water regions exist");
assert.equal(beach.surface, "sand");
assert.equal(beach.traversal, "walkable");
assert.equal(water.surface, "water");
assert.equal(water.traversal, "water");
assert.equal(beach.decorations.length, 6);
assert.equal(water.ripples.length, 3);

for (const region of [beach, water]) {
  const path = renderer.createPathGeometry(region.path.commands);
  const flattened = renderer.flattenPathGeometry(path);
  assert.equal(flattened.length, 1);
  assert.equal(flattened[0].closed, true);
  assert.ok(flattened[0].points.length >= 20);
}
const waterPath = renderer.createPathGeometry(water.path.commands);
const waterPolygon = renderer.pathGeometryToCollisionPolygons(waterPath)[0].points;
assert.ok(inside({ x: 1200, y: 900 }, waterPolygon), "known water point is inside");
assert.ok(!inside({ x: 1100, y: 700 }, waterPolygon), "known land point is outside water");
assert.ok(!inside({ x: 900, y: 900 }, waterPolygon), "outside point is outside water");


const compoundPath = renderer.createPathGeometry([
  { type: "moveTo", x: 0, y: 0 },
  { type: "lineTo", x: 100, y: 0 },
  { type: "lineTo", x: 100, y: 100 },
  { type: "lineTo", x: 0, y: 100 },
  { type: "closePath" },
  { type: "moveTo", x: 30, y: 30 },
  { type: "lineTo", x: 70, y: 30 },
  { type: "lineTo", x: 70, y: 70 },
  { type: "lineTo", x: 30, y: 70 },
  { type: "closePath" }
]);
const compoundWall = renderer.buildWall({ id: "test-compound-wall", path: compoundPath });
assert.equal(compoundWall.collisionPolygons.length, 2, "compound wall retains both contour rings");
function insideRings(point, rings) {
  return rings.reduce((result, ring) => result !== inside(point, ring.points), false);
}
assert.ok(insideRings({ x: 10, y: 10 }, compoundWall.collisionPolygons), "compound wall outer area is solid");
assert.ok(!insideRings({ x: 50, y: 50 }, compoundWall.collisionPolygons), "compound wall inner hole remains open");
const fillRules = [], clipRules = [];
const fakeContext = {
  save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
  stroke() {}, fill(rule) { fillRules.push(rule); }, clip(rule) { clipRules.push(rule); },
  createLinearGradient() { return { addColorStop() {} }; }
};
renderer.drawWall(fakeContext, compoundWall);
assert.ok(fillRules.includes("evenodd"), "compound wall drawing uses even-odd fill");
assert.ok(clipRules.includes("evenodd"), "compound wall drawing clips with even-odd fill");


const terrainFillRules = [], terrainClipRules = [];
const fakeTerrainContext = {
  save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
  stroke() {}, fill(rule) { terrainFillRules.push(rule); }, clip(rule) { terrainClipRules.push(rule); },
  createLinearGradient() { return { addColorStop() {} }; }
};
renderer.drawTerrainRegion(fakeTerrainContext, {
  surface: "water",
  path: compoundPath,
  bounds: { x: 0, y: 0, w: 100, h: 100 },
  ripples: []
});
assert.ok(terrainFillRules.includes("evenodd"), "compound terrain uses even-odd fill");
assert.ok(terrainClipRules.includes("evenodd"), "compound water ripples clip with even-odd fill");

const lWall = obstacles.find((wall) => wall.id === "test-l-wall");
assert.ok(lWall, "L-shaped wall exists in the test scene");
const lWallPath = renderer.createPathGeometry(lWall.path.commands);
const lWallPolygons = renderer.pathGeometryToCollisionPolygons(lWallPath);
assert.equal(lWallPolygons.length, 1, "L-shaped wall is a single closed collision contour");
const lWallRing = lWallPolygons[0].points;
assert.ok(inside({ x: 900, y: 380 }, lWallRing), "L-shaped wall upper arm is solid");
assert.ok(inside({ x: 850, y: 500 }, lWallRing), "L-shaped wall vertical arm is solid");
assert.ok(!inside({ x: 930, y: 500 }, lWallRing), "L-shaped wall concave notch remains open");
assert.ok(!inside({ x: 1080, y: 500 }, lWallRing), "space beyond the L-shaped wall remains open");
assert.ok(lWallRing.length >= 6, "L-shaped contour retains its full polygon geometry");

const gate = obstacles.find((wall) => wall.id === "test-gate");
assert.ok(gate?.gate, "test gate remains explicitly marked as a gate");
const gatePolygons = renderer.pathGeometryToCollisionPolygons(
  renderer.createPathGeometry(gate.path.commands)
);
assert.equal(gatePolygons.length, 1, "gate collision contour remains closed and singular");
const gateClipRules = [];
let gateFillRectCount = 0;
const fakeGateContext = {
  save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
  stroke() {}, fill() {}, clip(rule) { gateClipRules.push(rule); },
  fillRect() { gateFillRectCount += 1; },
  createLinearGradient() { return { addColorStop() {} }; }
};
renderer.drawGate(fakeGateContext, {
  ...renderer.buildWall({ id: gate.id, path: renderer.createPathGeometry(gate.path.commands) }),
  gate: true
});
assert.ok(gate.gate, "gate drawing path is represented by an explicitly gated obstacle");
assert.ok(gateClipRules.includes("evenodd"), "gate rendering clips its fill to the gate contour");
assert.ok(gateFillRectCount > 0, "gate rendering paints its slatted surface");

const cave = obstacles.find((wall) => wall.id === "test-natural-cave-rim");
assert.ok(cave, "C-shaped cave rim exists");
const cavePath = renderer.createPathGeometry(cave.path.commands);
const cavePolygon = renderer.pathGeometryToCollisionPolygons(cavePath)[0].points;
assert.ok(inside({ x: 1385, y: 385 }, cavePolygon), "cave rim remains solid");
assert.ok(!inside({ x: 1260, y: 450 }, cavePolygon), "cave interior remains open");
assert.ok(!inside({ x: 1125, y: 480 }, cavePolygon), "west-facing cave mouth remains open");
assert.ok(!inside({ x: 1000, y: 300 }, cavePolygon), "outside cave remains outside rim");

console.log("T3 terrain geometry regression: PASS");
console.log(JSON.stringify({
  beach: { vertices: renderer.flattenPathGeometry(renderer.createPathGeometry(beach.path.commands))[0].points.length,
    area: Math.round(area(renderer.pathGeometryToCollisionPolygons(renderer.createPathGeometry(beach.path.commands))[0].points)) },
  water: { vertices: renderer.flattenPathGeometry(waterPath)[0].points.length, area: Math.round(area(waterPolygon)) },
  lWall: { vertices: lWallRing.length, notchOpen: true },
  gate: { vertices: gatePolygons[0].points.length, gateFlag: gate.gate },
  cave: { vertices: cavePolygon.length, area: Math.round(area(cavePolygon)), interiorOpen: true, westMouthOpen: true }
}, null, 2));
