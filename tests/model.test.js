import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse, serialize, catalog, key, stableSort, reorder, validate, search, moveMatches } from '../model.js';
const original = fs.readFileSync(new URL('../pokemon_moves.txt', import.meta.url), 'utf8');
const all = parse(original);
const names = catalog(JSON.parse(fs.readFileSync(new URL('../moves.json', import.meta.url), 'utf8')));
test('original file round-trips exactly and all names are recognized', () => {
  assert.equal(all.length, 451);
  assert.equal(serialize(all), original);
  assert.equal(validate(all, names), '');
  assert.equal(names.get(key('Thunder Punch')), 'Thunderpunch');
  assert.equal(names.get(key('Sand Attack')), 'Sand-Attack');
});
test('level sorting remains stable, drag inherits correct adjacent level', () => {
  const moves = [{level:1,move:'Scratch'}, {level:7,move:'Ember'}, {level:10,move:'Rage'}, {level:13,move:'Metal Claw'}, {level:17,move:'Slash'}];
  reorder(moves, 1, 3, true);
  assert.deepEqual(moves.map(m=>[m.level,m.move]), [[1,'Scratch'],[10,'Rage'],[13,'Metal Claw'],[13,'Ember'],[17,'Slash']]);
  reorder(moves, 4, 1, true);
  assert.deepEqual(moves.map(m=>[m.level,m.move]), [[1,'Scratch'],[10,'Slash'],[10,'Rage'],[13,'Metal Claw'],[13,'Ember']]);
  moves.push({level:1,move:'Growl'}); stableSort(moves);
  assert.deepEqual(moves.slice(0,2).map(m=>m.move), ['Scratch','Growl']);
});
test('TM reorder keeps values and invalid/duplicate entries block publishing', () => {
  const p = structuredClone(all.find(p=>p.name==='Charmander'));
  const before = p.tms[0]; reorder(p.tms, 0, 3, false); assert.equal(p.tms[3],before);
  p.tms.push(p.tms[0]); assert.match(validate([p],names), /duplicate TM/);
  p.tms.pop(); p.moves.push({level:1,move:''}); assert.match(validate([p],names), /valid level-up/);
  p.moves.pop(); assert.equal(validate([p],names),'');
});
test('search supports both kinds and exact learner matches', () => {
  assert.deepEqual(search(all,names,'Charmander')[0],{type:'pokemon',name:'Charmander'});
  assert.deepEqual(search(all,names,'Thunder Punch')[0],{type:'move',name:'Thunderpunch'});
  assert.deepEqual(moveMatches(all.find(p=>p.name==='Charmander'),'Ember'),[true,true]);
});
