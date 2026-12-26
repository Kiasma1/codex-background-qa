// Offline. node tests/eval-retrieval.mjs <restored-store> <cases.json|->  or  --self-test
// JSON array, e.g. [{"tags":["color"],"target":"K-BLUE","expect":["miss",1,1]}].
// Expectations in quick, standard, full order: 1-based rank, "miss", "deferred",
// or "empty" for a query that must return nothing. Output omits catalog content.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {assert, catalog, digest, json, plain, recommend} from '../skills/background-qa/scripts/knowledge.mjs';

const modes = ['quick', 'standard', 'full'];
const project = 'unregistered-retrieval-eval';
const suite = {project, features: [], cases: []};
const strings = xs => Array.isArray(xs) && xs.every(x => typeof x === 'string' && x.trim());
const valid = x => ['empty', 'miss', 'deferred'].includes(x) || (Number.isSafeInteger(x) && x > 0);

function evaluate(db, cases) {
  const key = digest(project);
  assert(!db.profiles[key] && !Object.values(db.evidence).some(e => e.project === key), 'Requires a fresh project');
  assert(Array.isArray(cases) && cases.length, 'Expected a nonempty list of cases');
  const rows = cases.flatMap((test, index) => {
    const {tags = [], exclude = [], changed = [], target, expect} = test;
    const expected = Array.isArray(expect) ? expect : modes.map(() => expect);
    assert(Object.keys(test).every(k => ['tags','exclude','changed','target','expect'].includes(k)) &&
      [tags, exclude, changed].every(strings) && expected.length === modes.length && expected.every(valid),
      'Invalid case ' + (index + 1));
    const pattern = db.patterns.find(p => p.id === target);
    assert(pattern || (target === undefined && expected.every(x => x === 'empty')), 'Unknown target in case ' + (index + 1));
    return modes.map((effective, i) => {
      const plan = {effective, changed, impact: [], ids: []};
      const query = data => recommend(data, suite, plan, {tags, exclude});
      const {items, eligible, deferred} = query(db);
      const rank = items.findIndex(item => item.id === target) + 1;
      // Retry just this target to distinguish a quota cut from an eligibility filter.
      const delayed = !rank && pattern && deferred && query({...db, patterns:[pattern]}).items.length;
      const actual = expected[i] === 'empty' ? (eligible ? 'nonempty' : 'empty') : rank || (delayed ? 'deferred' : 'miss');
      return {case:index + 1, mode:effective, eligible, deferred, expected:expected[i], actual, pass:expected[i] === actual};
    });
  });
  return {passed:rows.filter(x => x.pass).length, total:rows.length, rows};
}

function synthetic() {
  const db = {
    profiles:{}, evidence:{}, tax:{signals:{color:'color|colour', time:'time'}},
    patterns:Array.from({length:11}, (_, i) => ({
      id:'K-TEST-' + String(i).padStart(2,'0'), tags:['color'], sources:[], priority:'P2', level:'L1', origin:'product'
    }))
  };
  const target = db.patterns[0].id;
  const cases = [
    {expect:'empty'},
    {tags:['color'], target, expect:['miss',1,1]},
    {changed:['colour'], target, expect:1},
    {changed:['colour'], exclude:['color'], target, expect:'miss'},
    {changed:['colour'], target:db.patterns.at(-1).id, expect:['deferred','deferred',11]}
  ];
  const result = evaluate(db, cases);
  // A matching case ID alone must not turn a suggestion into a linked test.
  const binding = {caseId:'SAMPLE', testName:'read color'};
  db.profiles[digest(project)] = {adapt:{[target]:{feature:'FORM', binding}}};
  const features = [{id:'FORM', title:'color picker'}, {id:'OTHER', title:'independent'}];
  const checks = [['FORM','write color','suggested'], ['OTHER','read color','suggested'], ['FORM','read color','linked']];
  for (const [feature, testName, status] of checks) {
    const registered = {...suite, features, cases:[{feature, id:'SAMPLE', tests:[testName]}]};
    const plan = recommend(db, registered, {effective:'full', ids:[]}, {tags:['color']});
    assert(plan.items.find(x => x.id === target)?.status === status, 'Incorrect test binding');
  }
  return {...result, bindingChecks:checks.length};
}

try {
  const [store, path] = process.argv.slice(2);
  const self = store === '--self-test';
  assert(self ? process.argv.length === 3 : process.argv.length === 4, 'Expected <restored-store> <cases.json|-> or --self-test');
  const result = self ? synthetic() : evaluate(catalog(plain(resolve(store), true)),
    path === '-' ? JSON.parse(readFileSync(0, 'utf8')) : json(path));
  console.log(JSON.stringify(result));
  if (result.passed !== result.total) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message);
  process.exitCode = 2;
}
