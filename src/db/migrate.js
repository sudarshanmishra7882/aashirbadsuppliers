require('dotenv').config();
const { migratePart1 } = require('./migrate_part1');
const { migratePart2 } = require('./migrate_part2');
const { migratePart3 } = require('./migrate_part3');
const { migratePart4 } = require('./migrate_part4');
async function migrate(){
  const db = await migratePart1();
  await migratePart2(db);
  await migratePart3(db);
  await migratePart4(db);
}
if(require.main===module){ migrate().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});}
module.exports={migrate};
