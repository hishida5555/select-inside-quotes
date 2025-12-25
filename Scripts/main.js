exports.activate = function () {
  nova.commands.register("select-inside-quotes", (editorOrWorkspace) => {
    const editor = TextEditor.isTextEditor(editorOrWorkspace)
      ? editorOrWorkspace
      : nova.workspace.activeTextEditor;

    if (!editor) return;

    const doc = editor.document;

    // エスケープ判定（直前の \ が奇数ならエスケープ扱い）
    function isEscaped(text, i) {
      let bs = 0;
      for (let k = i - 1; k >= 0 && text[k] === "\\"; k--) bs++;
      return bs % 2 === 1;
    }

    // バッククォートが「フェンス」(``` や ````) の一部なら true（=無視したい）
    function isFenceBacktick(text, i) {
      if (text[i] !== "`") return false;
      const prev = i > 0 ? text[i - 1] : "";
      const next = i + 1 < text.length ? text[i + 1] : "";
      return prev === "`" || next === "`"; // 2個以上の連続 backtick を除外
    }

    function findRight(text, from, q) {
      for (let i = from; i < text.length; i++) {
        if (text[i] !== q) continue;
        if (q === "`" && isFenceBacktick(text, i)) continue;
        if (!isEscaped(text, i)) return i;
      }
      return -1;
    }

    // --- 複数行バッククォート対応（フェンス除外込み） ---
    function findEnclosingBackticks(doc, anchorIndex) {
      const len = doc.length;
      if (typeof len !== "number" || len <= 0) return null;

      // 大きすぎるファイル対策（必要なら調整）
      const MAX_SCAN = 400_000; // 40万文字まで
      const half = Math.floor(MAX_SCAN / 2);

      const start = Math.max(0, anchorIndex - half);
      const end = Math.min(len, anchorIndex + half);

      const baseText = doc.getTextInRange(new Range(start, end));
      const local = anchorIndex - start;

      // 左へ: 開始 ` を探す（フェンスは無視）
      let open = -1;
      for (let i = local - 1; i >= 0; i--) {
        if (baseText[i] !== "`") continue;
        if (isFenceBacktick(baseText, i)) continue;
        if (isEscaped(baseText, i)) continue;
        open = i;
        break;
      }
      if (open === -1) return null;

      // 右へ: 終了 ` を探す（フェンスは無視）
      let close = -1;
      for (let i = Math.max(local, open + 1); i < baseText.length; i++) {
        if (baseText[i] !== "`") continue;
        if (isFenceBacktick(baseText, i)) continue;
        if (isEscaped(baseText, i)) continue;
        close = i;
        break;
      }
      if (close === -1) return null;

      // ` の内側（open+1 .. close）
      const absStart = start + open + 1;
      const absEnd = start + close;

      if (absStart < 0 || absEnd > len || absEnd <= absStart) return null;
      return new Range(absStart, absEnd);
    }

    const quoteChars = new Set(["'", '"', "`"]);
    const newRanges = [];
    let changed = false;

    for (const sel of editor.selectedRanges) {
      const anchorIndex = sel.empty ? sel.start : sel.end;

      // 1) 同一行で ' " ` を探す（` はフェンス除外）
      let didSelect = false;

      let lineRange = null;
      try {
        lineRange = doc.getLineRangeForRange(new Range(anchorIndex, anchorIndex));
      } catch (e) {
        lineRange = null;
      }

      if (lineRange) {
        const lineText = doc.getTextInRange(lineRange);

        const selStartInLine = Math.max(0, sel.start - lineRange.start);
        const selEndInLine = Math.max(0, sel.end - lineRange.start);
        const cursorInLine = Math.max(0, anchorIndex - lineRange.start);

        let open = -1;
        let close = -1;
        let qchar = null;

        const leftStart = Math.min(cursorInLine - 1, lineText.length - 1);
        for (let i = leftStart; i >= 0; i--) {
          const c = lineText[i];
          if (!quoteChars.has(c)) continue;
          if (c === "`" && isFenceBacktick(lineText, i)) continue;
          if (isEscaped(lineText, i)) continue;

          const rightFrom = Math.max(i + 1, selEndInLine);
          const r = findRight(lineText, rightFrom, c);
          if (r !== -1) {
            open = i;
            close = r;
            qchar = c;
            break;
          }
        }

        // 「すでにクォート込みで選択している」場合は内側に寄せる
        if (open === -1 && !sel.empty) {
          const a = selStartInLine;
          const b = selEndInLine - 1;
          const leftChar = lineText[a];
          const rightChar = lineText[b];
          if (
            a >= 0 &&
            b >= 0 &&
            leftChar === rightChar &&
            quoteChars.has(leftChar) &&
            !(leftChar === "`" && (isFenceBacktick(lineText, a) || isFenceBacktick(lineText, b))) &&
            !isEscaped(lineText, a) &&
            !isEscaped(lineText, b)
          ) {
            open = a;
            close = b;
            qchar = leftChar;
          }
        }

        if (open !== -1 && close !== -1 && close > open) {
          const absStart = lineRange.start + open + 1;
          const absEnd = lineRange.start + close;
          newRanges.push(new Range(absStart, absEnd));
          changed = true;
          didSelect = true;
        }
      }

      // 2) 同一行で見つからなければ、複数行 `...` を探索（フェンス除外）
      if (!didSelect) {
        const r = findEnclosingBackticks(doc, anchorIndex);
        if (r) {
          newRanges.push(r);
          changed = true;
          didSelect = true;
        }
      }

      if (!didSelect) newRanges.push(sel);
    }

    if (changed) editor.selectedRanges = newRanges;
  });
};

exports.deactivate = function () {};
