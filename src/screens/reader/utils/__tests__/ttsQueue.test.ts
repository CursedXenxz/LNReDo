import {
  buildTtsQueueFromHtml,
  normalizeTtsText,
  parseCustomBracketPairs,
  removeBracketedText,
} from '../ttsQueue';

describe('background TTS queue', () => {
  it('preserves paragraph order without duplicating inline markup', () => {
    expect(
      buildTtsQueueFromHtml(
        '<section><p>First <em>paragraph</em></p><p><span>Second</span></p></section>',
      ),
    ).toEqual(['First paragraph', 'Second']);
  });

  it('preserves intentionally repeated paragraphs', () => {
    expect(buildTtsQueueFromHtml('<p>Same</p><p>Same</p>')).toEqual([
      'Same',
      'Same',
    ]);
  });

  it('drops divider-only paragraphs', () => {
    expect(
      buildTtsQueueFromHtml('<p>Before</p><p>———</p><p>After</p>'),
    ).toEqual(['Before', 'After']);
  });

  it('normalizes whitespace and surrounding quotes', () => {
    expect(normalizeTtsText('  “Hello   world.” ')).toBe('Hello world.');
  });

  it('preserves word boundaries across line breaks', () => {
    expect(
      buildTtsQueueFromHtml('<p>Hello<br>world</p><p>One<br><br>more line</p>'),
    ).toEqual(['Hello world', 'One more line']);
  });

  it('silences bracketed text when the option is on', () => {
    expect(
      buildTtsQueueFromHtml(
        '<p>He laughed (a quiet sound) and [notes] left.</p><p>(Only this)</p>',
        { silenceBrackets: true },
      ),
    ).toEqual(['He laughed and left.']);
    expect(buildTtsQueueFromHtml('<p>He laughed (a quiet sound).</p>')).toEqual(
      ['He laughed (a quiet sound).'],
    );
  });

  it('silences the wider built-in bracket types', () => {
    expect(
      removeBracketedText('A «one» B 《two》 C 〈three〉 D （four） E'),
    ).toBe('A  B  C  D  E');
  });

  it('parses custom bracket pairs from a plain string', () => {
    expect(parseCustomBracketPairs('⸨⸩, ^~')).toEqual({
      '⸨': '⸩',
      '^': '~',
    });
    expect(parseCustomBracketPairs('')).toEqual({});
    expect(parseCustomBracketPairs(undefined)).toEqual({});
  });

  it('silences custom bracket pairs on top of the built-ins', () => {
    expect(
      buildTtsQueueFromHtml('<p>Keep ⸨drop this⸩ and (this) too.</p>', {
        silenceBrackets: true,
        silenceCustomPairs: '⸨⸩',
      }),
    ).toEqual(['Keep and too.']);
    expect(
      buildTtsQueueFromHtml('<p>Keep ⸨this⸩ text.</p>', {
        silenceCustomPairs: '⸨⸩',
      }),
    ).toEqual(['Keep ⸨this⸩ text.']);
  });

  it('applies pronunciation edits per word, case-insensitively', () => {
    expect(
      buildTtsQueueFromHtml('<p>Xiao Yan smiled. XIAO nodded.</p>', {
        pronunciations: { Xiao: 'Shiao', Yan: 'Yen' },
      }),
    ).toEqual(['Shiao Yen smiled. Shiao nodded.']);
  });
});
