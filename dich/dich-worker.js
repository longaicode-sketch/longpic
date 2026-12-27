// Chạy bộ dịch Bergamot (bộ dịch của Firefox, giấy phép MPL-2.0) trong Web Worker. Nội dung không rời khỏi máy.
// Mỗi Worker chỉ nạp một tuyến (một mô hình, hoặc hai mô hình khi phải qua tiếng Anh); đổi tuyến thì dich.js tạo Worker mới.
let M, S, R = [];
const GEMM = { int8_prepare_a: 'int8PrepareAFallback', int8_prepare_b: 'int8PrepareBFallback', int8_prepare_b_from_transposed: 'int8PrepareBFromTransposedFallback', int8_prepare_b_from_quantized_transposed: 'int8PrepareBFromQuantizedTransposedFallback', int8_prepare_bias: 'int8PrepareBiasFallback', int8_multiply_and_add_bias: 'int8MultiplyAndAddBiasFallback', int8_select_columns_of_b: 'int8SelectColumnsOfBFallback' };
const CONFIG = ['beam-size: 1', 'normalize: 1.0', 'word-penalty: 0', 'cpu-threads: 0', 'gemm-precision: int8shiftAlphaAll', 'skip-cost: true', 'alignment: soft', 'quiet: true', 'quiet-translation: true', 'max-length-break: 128', 'mini-batch-words: 1024', 'workspace: 128', 'max-length-factor: 2.0'].join('\n') + '\n';
function mem(buf, align) { const b = new Uint8Array(buf), m = new M.AlignedMemory(b.length, align); m.getByteArrayView().set(b); return m; }
function engine(glue, wasm) {
  return new Promise((ok, no) => {
    const Module = self.Module = { print() { }, printErr() { }, onAbort: e => no(new Error('Bộ dịch dừng: ' + e)), onRuntimeInitialized: () => ok(Module), instantiateWasm(info, accept) { const g = {}; for (const k in GEMM) g[k] = (...a) => Module.asm[GEMM[k]](...a); WebAssembly.instantiate(wasm, { ...info, wasm_gemm: g }).then(r => accept(r.instance || r)).catch(no); return {}; } };
    importScripts(glue);
  });
}
/** Cặp câu gốc và câu dịch do bộ dịch cho biết, đổi từ vị trí byte sang vị trí chữ. */
function link(x, src, trg) {
  const pos = t => { const b = new TextEncoder().encode(t), d = new TextDecoder(); return b.length === t.length ? k => k : k => d.decode(b.subarray(0, k)).length; }, a = pos(src), b = pos(trg), out = [];
  for (let k = 0, n = x.size(); k < n; k++) { const s = x.getSourceSentence(k), t = x.getTranslatedSentence(k); if (s.end > s.begin && t.end > t.begin) out.push([a(s.begin), a(s.end), b(t.begin), b(t.end)]); } return out;
}
const DO = {
  async open({ glue, wasm, route }) {
    M = await engine(glue, wasm); S = new M.BlockingService({ cacheSize: 0 });
    for (const f of route) { const v = new M.AlignedMemoryList(); (f.vocab ? [f.vocab] : [f.src, f.trg]).forEach(b => v.push_back(mem(b, 64))); R.push(new M.TranslationModel(CONFIG, mem(f.model, 256), mem(f.lex, 64), v, null)); }
  },
  tr({ texts, html, pairs }) {
    const I = new M.VectorString(), O = new M.VectorResponseOptions(); for (const t of texts) { I.push_back(t); O.push_back({ alignment: false, html: !!html, qualityScores: false }); }
    const r = R.length > 1 ? S.translateViaPivoting(R[0], R[1], I, O) : S.translate(R[0], I, O), out = texts.map((_, i) => { const x = r.get(i), text = x.getTranslatedText(); return pairs ? { text, pairs: link(x, texts[i], text) } : text; }); r.delete(); I.delete(); O.delete(); return out;
  }
};
self.onmessage = async e => { const { id, name, args } = e.data; try { self.postMessage({ id, ok: await DO[name](args) }); } catch (x) { self.postMessage({ id, error: typeof x === 'number' ? 'Bộ dịch gặp lỗi hoặc máy không đủ bộ nhớ.' : x?.message || String(x) }); } };
