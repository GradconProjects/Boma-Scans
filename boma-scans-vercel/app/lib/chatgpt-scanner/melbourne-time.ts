const formatter = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Melbourne", day: "2-digit", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "short",
});

export function melbourneStamp(time: number) {
  return formatter.format(time);
}
