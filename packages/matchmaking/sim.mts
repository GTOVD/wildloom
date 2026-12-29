import { formatSimReport, runAllSimulations } from "./src/index.ts";

const report = runAllSimulations();
console.log(formatSimReport(report));
console.log(JSON.stringify(report, null, 2));
