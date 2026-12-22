/* Take the owner's Social Studio out of the published app.

   index.html is the one source, and the tests and the daily graphics jobs
   read the studio's card code from it. Readers have no use for it, so the
   build removes everything between the studio markers before it ships. */
const START = '/* studio:start */', END = '/* studio:end */';

export function stripStudio(html) {
  let out = '', at = 0, blocks = 0;
  for (;;) {
    const i = html.indexOf(START, at);
    if (i < 0) break;
    const j = html.indexOf(END, i);
    if (j < 0) throw new Error('a studio:start marker has no studio:end');
    const nested = html.indexOf(START, i + 1);
    if (nested > 0 && nested < j) throw new Error('studio markers are nested');
    out += html.slice(at, i);
    at = j + END.length;
    blocks++;
  }
  const res = out + html.slice(at);
  if (!blocks) throw new Error('index.html has lost its studio markers');
  if (res.includes(END)) throw new Error('a studio:end marker has no studio:start');
  return res;
}

/* The private build keeps the studio and switches it on. */
export const enableStudio = (html) => html.replace('<script>', '<script>window.GE_OWNER=true;</script>\n<script>');
