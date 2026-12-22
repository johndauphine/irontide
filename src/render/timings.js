/** GPU time per pass, measured with timer queries. Off unless the page is opened with `?profile`. */
export class Timings {
  constructor(renderer, enabled) {
    this.gl = renderer.getContext();
    this.extension = enabled ? this.gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
    this.enabled = Boolean(this.extension);
    this.results = {}; // name -> smoothed milliseconds
    this.waiting = [];
    this.free = [];
  }

  begin() {
    if (!this.enabled) return;
    const { gl } = this;
    while (this.waiting.length && gl.getQueryParameter(this.waiting[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, name } = this.waiting.shift();
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      this.results[name] = (this.results[name] ?? ms) * 0.9 + ms * 0.1;
      this.free.push(query);
    }
    this.#open();
  }

  /** The work since the last mark belongs to `name`. */
  mark = (name) => {
    if (!this.enabled || !this.current) return;
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.waiting.push({ query: this.current, name });
    this.#open();
  };

  end() {
    if (!this.enabled || !this.current) return;
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.free.push(this.current); this.current = null;
  }

  #open() {
    this.current = this.free.pop() ?? this.gl.createQuery();
    this.gl.beginQuery(this.extension.TIME_ELAPSED_EXT, this.current);
  }
}
