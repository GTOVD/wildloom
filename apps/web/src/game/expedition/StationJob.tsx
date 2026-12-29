"use client";

import type { Journal } from "@wildloom/protocol";

export function StationJob({ job }: { job?: Journal["job"] }) {
  if (!job) return null;
  return <section className="station-job">
    <h3>Station request</h3>
    <p>{job.title}. Cosmetic field patch only; this does not change stats.</p>
    <ol>
      {job.steps.map(step =>
        <li key={step.id}>{step.done ? "Done · " : "Next · "}{step.label}</li>)}
    </ol>
    <p>{job.hint}</p>
    {job.patch && <p>Field patch: {job.patch}</p>}
  </section>;
}
