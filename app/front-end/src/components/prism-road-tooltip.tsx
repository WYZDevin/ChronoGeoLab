import type { RoadWindow } from '@/interfaces/prism';
import { formatPrismTime, prismDateAndZone } from '@/utils/prism-time';

export function PrismRoadTooltip({ roadWindow, originMs, sliceTimeMs }: { roadWindow: RoadWindow; originMs: number; sliceTimeMs?: number }) {
  const [firstEarliest, firstLatest, lastEarliest, lastLatest, edgeId] = roadWindow;
  const ends = [
    { label: 'First', earliest: firstEarliest, latest: firstLatest },
    { label: 'Last', earliest: lastEarliest, latest: lastLatest },
  ].map(({ label, earliest, latest }) => ({
    label,
    times: [earliest, latest].map(seconds => new Date(Math.round(originMs + seconds * 1000))),
    activitySeconds: (latest - earliest).toFixed(2),
  }));
  const dateAndZone = prismDateAndZone.format(ends[0].times[0]);
  const sharedDate = ends.every(end => end.times.every(time => prismDateAndZone.format(time) === dateAndZone));

  return (
    <table className="w-full border-collapse text-left tabular-nums">
      <caption className="pb-2 text-left text-sm font-semibold text-foreground">
        {edgeId < 0 ? 'Anchor access' : `Road segment ${edgeId}`}
        {sharedDate && <span className="block text-xs font-normal text-muted-foreground">{dateAndZone}</span>}
        {sliceTimeMs != null && <span className="block text-xs font-normal text-muted-foreground">
          Slice · <time dateTime={new Date(sliceTimeMs).toISOString()}>{formatPrismTime(sliceTimeMs)}</time>
        </span>}
      </caption>
      <thead className="border-y bg-muted text-muted-foreground">
        <tr className="[&>th]:px-1 [&>th]:py-1 [&>th]:align-bottom [&>th]:font-medium">
          <th scope="col">Endpoint</th>
          <th scope="col">Earliest arrival</th>
          <th scope="col">Latest departure</th>
          <th scope="col" className="text-right">Available activity</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {ends.map(({ label, times, activitySeconds }) => (
          <tr key={label} className="align-top [&>*]:px-1 [&>*]:py-1">
            <th scope="row" className="font-medium">{label}</th>
            {times.map((time, column) => (
              <td key={column}>
                <time dateTime={time.toISOString()}>
                  <span className="whitespace-nowrap">{formatPrismTime(time.getTime())}</span>
                  {!sharedDate && <span className="block text-muted-foreground">{prismDateAndZone.format(time)}</span>}
                </time>
              </td>
            ))}
            <td className="whitespace-nowrap text-right">{activitySeconds} s</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td colSpan={4} className="border-t pt-1.5 text-muted-foreground">
          Endpoints follow the coordinate order of this road segment.
        </td></tr>
      </tfoot>
    </table>
  );
}
