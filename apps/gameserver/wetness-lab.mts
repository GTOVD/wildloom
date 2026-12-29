// D05 wetness lab sim. Live hunts stay on resolveTurn.
// From apps/gameserver: node --import tsx wetness-lab.mts
import { simulateWetnessLab } from "./src/wetnessLab.js";

const pct = (value: number): string => `${(100 * value).toFixed(2)}%`;
const report = simulateWetnessLab(64);

console.log("D05 wetness lab, always-strike, level 5, both seats.");
console.log(`pairing: ${report.pairing}`);
console.log(`seeds per seat: ${report.seeds}`);
console.log(`Stone dry opening damage: ${report.openingDamageDry.toFixed(3)}`);
console.log(`Stone wet opening damage: ${report.openingDamageWet.toFixed(3)}`);
console.log(`Tide dry opening damage: ${report.tideOpeningDry.toFixed(3)}`);
console.log(`Tide wet opening damage: ${report.tideOpeningWet.toFixed(3)}`);
console.log(`dry Volt score p1 seat: ${pct(report.dry.p1Volt.voltScore)} (${report.dry.p1Volt.voltWins}/${report.dry.p1Volt.foeWins}/${report.dry.p1Volt.draws})`);
console.log(`dry Volt score p2 seat: ${pct(report.dry.p2Volt.voltScore)} (${report.dry.p2Volt.voltWins}/${report.dry.p2Volt.foeWins}/${report.dry.p2Volt.draws})`);
console.log(`wet Volt score p1 seat: ${pct(report.wet.p1Volt.voltScore)} (${report.wet.p1Volt.voltWins}/${report.wet.p1Volt.foeWins}/${report.wet.p1Volt.draws})`);
console.log(`wet Volt score p2 seat: ${pct(report.wet.p2Volt.voltScore)} (${report.wet.p2Volt.voltWins}/${report.wet.p2Volt.foeWins}/${report.wet.p2Volt.draws})`);
console.log(`dry Volt score both seats: ${pct(report.dryVoltScore)}`);
console.log(`wet Volt score both seats: ${pct(report.wetVoltScore)}`);
console.log(`Volt benefit (wet - dry): ${pct(report.voltBenefit)}`);
console.log(`wet Stone Dry-once Volt score: ${pct(report.stoneDryOnceVoltScore)}`);
console.log(`wet Stone Guard-once Volt score: ${pct(report.stoneGuardOnceVoltScore)}`);
