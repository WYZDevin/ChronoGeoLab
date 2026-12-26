import { Download } from 'lucide-react';

export function GroupAnalysisGuide() {
  return (
    <details className="px-4 py-3 text-xs text-muted-foreground">
      <summary className="cursor-pointer text-label font-medium text-primary-hover">Group analysis in Python</summary>
      <p className="mt-2 leading-5">
        In Space-Time Cube, choose a person ID column and keep All IDs.
        Export the Quality CSV or Exposure CSV to compare groups locally with Python 3.10+.
      </p>
      <a className="mt-2 inline-flex min-h-8 items-center gap-1.5 font-medium text-primary-hover hover:underline"
        href={import.meta.env.BASE_URL + 'examples/group_analysis.py'} download="group_analysis.py">
        <Download className="size-4" /> Download Python example
      </a>
      <code className="mt-1 block break-words rounded bg-muted p-2 text-body">
        python group_analysis.py trajectory-quality.csv
      </code>
      <p className="mt-2 leading-5">
        To split the sample, add <code>--groups groups.csv</code> with one row per person and columns <code>person,group</code>.
      </p>
    </details>
  );
}
