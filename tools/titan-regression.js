// Titan preset regression. Run with: node tools/titan-regression.js
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EBM = require('../web/model.js');
const GCM = require('../web/gcm.js');
const Terrain = require('../web/terrain.js');
const world = Terrain.WORLDS.titan, p = Object.assign({}, Terrain.EARTH, world.planet);
const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
// Browser range controls used to silently round/clamp Titan to 0.20 g and 1.0% insolation.
for (const [id, value] of [['radius',p.radius],['gravity',p.gravity],['solar',p.flux],['obl',p.obliquity]]) {
  const tag=html.match(new RegExp('<input[^>]+id="'+id+'"[^>]*>'))[0];
  const attr = key => +tag.match(new RegExp(key+'="([^"]+)"'))[1];
  const min=attr('min'), max=attr('max'), step=attr('step');
  assert(value >= min && value <= max, id+' outside browser range');
  assert(Math.abs((value-min)/step-Math.round((value-min)/step)) < 1e-7, id+' silently rounded by range input');
}
function make(nlat, nlon, nlev, extra={}) {
  const {geo,elev,depth}=Terrain.flood(Terrain.generate(world.terrain,world.seed,nlat,nlon,{relief:1,rough:1}),world.land,nlat,nlon,3600);
  assert(geo.every(x=>x===1), 'Titan should use all land (no water oceans)');
  const params={...EBM.starParams(5772),nlat,nlon,nlev,co2:2**p.co2,S0:EBM.DEFAULTS.S0*p.flux/100,obliquity:p.obliquity,radius:6.371e6*p.radius,gravity:9.81*p.gravity,rotDays:p.rotDays,locked:p.locked,yearDays:p.yearDays,ecc:p.ecc,psurf:1e5*p.psurf,geoFlux:p.geoFlux,peri:p.peri,cpAir:1040,rAir:296.8,rayScale:1.05,startTa:world.start.Ta,startIce:0,ocLayers:3,ocDepth:3600,radScheme:'simple',vegFeedback:1,...extra};
  return GCM.createGCM(params,geo,null,elev,depth);
}
function finite(g, label) {
  const s=g.snapshot(); assert.equal(s.bad,false,label+' unstable');
  for(const key of ['Ts','Ta','q','cloud','precip','ul','vl','uu','vu','t500','sol']) assert(s[key].every(Number.isFinite),label+' nonfinite '+key);
  assert(Number.isFinite(s.global.Ta),label+' invalid mean');
  return s;
}
const titan=make(36,72,8);
titan.step(titan.stepsPerDay);
const s=finite(titan,'Titan (browser default 5°/8-level, first model day)');
assert(s.global.Ta>-230 && s.global.Ta<-140,'unexpected cryogenic temperature');
assert(titan.means().days>0 && titan.means().zTa.every(Number.isFinite),'provisional means unavailable');
console.log('Titan first day:',s.global.Ta.toFixed(2),'°C; finite temperature, wind, humidity, precipitation and clouds.');
const frozen=make(8,16,8,{startTa:-242});
frozen.step(8); finite(frozen,'Water frozen-out limit (simple)');
const band=make(8,16,4,{radScheme:'banded'});
band.step(8); finite(band,'Titan banded radiation smoke test');
console.log('Cryogenic simple and banded radiation checks passed.');

(async function workerRegression() {
  // The preview must not enter the completed-season history, and bad snapshots must not reach the UI.
  const src=fs.readFileSync(path.join(__dirname,'../web/gcm-worker.js'),'utf8');
  const out=[], timers=[]; let steps=0,bad=false;
  const fake={snapshot:()=>({bad,time:steps*10}),step(n){steps+=n},means:()=>({days:steps/500}),stepsPerDay:500,diurnal:true,solarDay:16,resetAcc(){throw Error('unexpected completed interval')}};
  const self={postMessage:m=>out.push(m)};
  new Function('self','importScripts','setTimeout','ClimateGCM','ClimateModel','GPUDyn','navigator',src)(self,()=>{},fn=>timers.push(fn),{createGCM:()=>fake},{},null,{});
  await self.onmessage({data:{cmd:'init',params:{startTa:-179,yearDays:1024},geo:[],gpu:false}});
  assert(out.some(m=>m.type==='preview'),'initial preview missing');
  assert(!out.some(m=>m.type==='means'),'preview incorrectly counted as completed interval');
  const before=out.length; bad=true; await timers.shift()();
  assert(out.slice(before).some(m=>m.type==='unstable'),'bad state not reported');
  assert(!out.slice(before).some(m=>m.type==='snap'),'bad state reached the interface');
  console.log('Worker preview and invalid-state checks passed.');
})().catch(err=>{console.error(err);process.exitCode=1});
