// Shared user-level installer. No runtime downloads or edits to harness settings.
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {parseArgs} from 'node:util';

const source = dirname(import.meta.dirname);
const name = 'background-qa';
const files = [
  'SKILL.md','agents/openai.yaml',
  ...['independent-qa','kiri','setup','knowledge','regression','vision','web','windows-review','windows']
    .map(f => 'references/'+f+'.md'),
  ...['adoption','adoption.test','source-record','sources','sources.test','coverage','evidence','evidence.test','export','export.test','knowledge-backup','knowledge-backup.test','knowledge-cli','knowledge',
    'knowledge.test','manual','manual.test','qa-session','register','regression','regression.test','report','selftest',
    'typex','vision','web','windows','workflow','workflow.test','workspace'].map(f => 'scripts/'+f+'.mjs'),
  'scripts/knowledge-defaults.json','scripts/package-lock.json','scripts/setup.ps1','scripts/typex_input.py'
];
const legacy = new Map([
  ['CB24CAE8D7DD0DC6A7BF7BD31A4F912A5B9B92CB1149F239909999846226B96A','10c97b1'],
  ['A0D388FA63F93AF83B0338431B57D661E968353340CF83148D57FB56427DBAD3','f7bd815'],
  ['AD871D138D51C52B188A9B68E03D3597588FE90EDFF32E01D41B23F8E1650212','89e253e'],
  ['F6C3654F8F3B4C43B95D032AB33D62E2F7DDE86BFCD6AEECE30511E5511D31BD','178d899'],
  ['3C3FE9E999A581BBF9F97475294A0553A955C356B3C902553193EE3A2D51B62B','82790cd'],
  ['915ABD3E4224EF0E82CFEA558ED6E62C08A413BE98873842701B38B2D5D00EBD','c49bb8a'],
  ['ECE2C3D761FD79B2AA3CCB0B11896CA6D1A8D7F7D2513BDE8ADA8CDB7E6EA991','13a52e9'],
  ['FB56FC403150CBEC374A4734F88D2013F75B9E02D2648B769C65A94DF6810975','be75cb8'],
  ['9FECB97FEA0DAB68D1465682973F6269148014D2A5D6BF01171BB7A006FBE436','windows-retry-preview'],
  ['ADB6BEE6024D63AA8D906389D1BC5BBC3E79EAFB7A619B5ABF13E8B9346F471B','network-retry-preview'],
  ['3501BEE65B4D41EC977D9D07ACD1EE4013042332534190BBE8E52611882D5A28','6f1587e'],
  ['D9FCE09D5C8D6A07EBC669B06D7D9BD24A6C1B51DA7D643B48E43E33878DA67A','backup-preview'],
  ['4A2D8C4D96B8B513C422EEAD0D7B02088E73302F631F3ED8EAEA7B3D629DA228','g5-local'],
  ['65CD4BA43F01BF17631BA06B19900BC115F6CA28177C8C84E4A8D9AC81D124D2','k3-local'],
  ['5A3FFBAF28C0D6838B216299DEDEECFECCDD2145D02E4B93F7DCC1FC5989A12F','k5-local'],
  ['C36A17AD00A1F589532B4070B08EB416C0DAF403D58F993B31AF631CD8F2BA02','g3-local'],
  ['84C665ED7A5FDD765E74AA55237F0A9B3099124DAF7A50709D7EAFA3F4FC3CCE','preview'],
  ['59E9733AE978E03AA55B90E74DD1377D52BDE6894C52250FA17CDA93F8598736','9d47146'],
  ['7BE8E703EA864FF8F83A7DDE60C7EFB1A31A3B6F2DADCB99E0565274DE0DDA5E','0d99cd2'],
  ['510FBFCEEEC6DC08307C7FF5EA3DB6D38A68CE82506615C81EE780DECBBE0739','634e178'],
  ['FED4339EBE38867DAF6A1F91CC038CF19EA0CB66747102EB6B2622AB82D10D4E','typex-preview'],
]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const stat = p => fs.lstatSync(p,{throwIfNoEntry:false});
const help = 'node '+basename(process.argv[1] || 'install.mjs')+' [--skills-dir ABSOLUTE_PARENT] [--check]\n' +
  'Default: ~/.agents/skills. Example: node install.mjs --skills-dir "/home/example/.claude/skills"\n' +
  'Use --check to compare installed files without writing. No model, network or runtime setup.';

function checkDirectory(path) {
  for(let p=path;;p=dirname(p)) {
    const s=stat(p);
    if(s && !s.isDirectory()) throw Error('Expected a plain directory, no links: '+p);
    if(p===dirname(p)) break;
  }
}

function inventory(root) {
  const rows=[];
  function visit(rel) {
    for(const item of fs.readdirSync(join(root,rel),{withFileTypes:true})) {
      const key=rel+item.name, path=join(root,key);
      if(item.isDirectory()) {
        rows.push(key+'/');
        visit(key+'/');
      } else {
        if(!item.isFile() || stat(path).size>1024*1024) throw Error('Unsupported or linked file: '+key);
        const bytes=fs.readFileSync(path);
        if(!Buffer.from(bytes.toString()).equals(bytes)) throw Error('Non-UTF8 file: '+key);
        rows.push(key+' '+sha(bytes.toString().replaceAll('\r\n','\n')));
      }
    }
  }
  visit('');
  return sha(rows.sort().join('\n'));
}

// The source manifest excludes caches, personal configuration and unrelated files.
function sourceDigest() {
  const rows=[];
  for(const key of files) {
    const file=join(source,key);
    if(!stat(dirname(file))?.isDirectory() || !stat(file)?.isFile())
      throw Error('Missing or linked skill resource: '+key);
    rows.push(key+' '+sha(fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')));
  }
  const expected=sha([...rows,'agents/','references/','scripts/'].sort().join('\n'));
  if(inventory(source)!==expected) throw Error('Unexpected files in skill source. Use a clean checkout.');
  return expected;
}

export function register(parent,check=false) {
  if(!isAbsolute(parent) || (process.platform==='win32' && !/^[a-z]:[\\/]/i.test(parent)))
    throw Error('Use a local absolute skills directory.');
  parent=resolve(parent);
  if(basename(parent)===name) throw Error('Specify the parent skills directory.');
  const dest=join(parent,name);
  if(parent===source || parent.startsWith(source+'/') || parent.startsWith(source+'\\'))
    throw Error('Choose a skills directory outside the source.');
  checkDirectory(dest);
  const expected=sourceDigest();
  const previous=stat(dest) && inventory(dest);
  if(previous===expected) return {status:'verified',path:dest};
  if(check) throw Error('Missing or different skill: '+dest);
  if(previous && !legacy.has(previous)) throw Error('Unrecognized or modified skill. No files changed: '+dest);
  const backups=join(homedir(),'.background-qa-backups');
  const backup=previous && join(backups,legacy.get(previous)+'-'+randomUUID());
  if(backup) checkDirectory(backups);
  fs.mkdirSync(parent,{recursive:true,mode:0o700});
  const stage=fs.mkdtempSync(join(parent,'.bgqa-stage-'));
  const next=join(stage,'payload');
  try {
    for(const key of files) {
      const to=join(next,key);
      fs.mkdirSync(dirname(to),{recursive:true,mode:0o700});
      fs.copyFileSync(join(source,key),to,fs.constants.COPYFILE_EXCL);
    }
    if(inventory(next)!==expected) throw Error('Staged skill verification failed.');
    checkDirectory(dest);
    if(backup) {
      fs.mkdirSync(backups,{recursive:true,mode:0o700});
      if(inventory(dest)!==previous || stat(backup)) throw Error('Upgrade target changed.');
      fs.renameSync(dest,backup);
    }
    try {
      if(stat(dest)) throw Error('Installation target changed.');
      fs.renameSync(next,dest);
    } catch(error) {
      if(backup && !stat(dest)) fs.renameSync(backup,dest);
      else if(backup) throw Error('Conflicting files. Previous skill preserved at '+backup);
      throw error;
    }
    if(inventory(dest)!==expected) throw Error('Installed skill changed. Check '+dest+(backup?' and '+backup:''));
    return {status:backup?'upgraded':'installed',path:dest,backup};
  } finally {
    if(dirname(stage)===parent && stat(stage)?.isDirectory())
      fs.rmSync(stage,{recursive:true,force:true});
  }
}

export function main() {
  try {
    const {values:v}=parseArgs({options:{'skills-dir':{type:'string'},check:{type:'boolean'},
      help:{type:'boolean',short:'h'},'check-source':{type:'boolean'}}});
    if(v.help) return console.log(help);
    const result=v['check-source']?{source:sourceDigest()}:register(
      v['skills-dir']??join(homedir(),'.agents','skills'),v.check);
    console.log(JSON.stringify(result));
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
if(process.argv[1] && resolve(process.argv[1])===import.meta.filename) main();
