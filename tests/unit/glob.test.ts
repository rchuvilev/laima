import { describe, expect, test } from 'bun:test';
import { matchesGlob, selects, globToRegExp } from '../../src/core/context/glob.ts';

describe('glob matcher', () => {
  test('* does not cross a path separator', () => {
    expect(matchesGlob('a.txt', '*.txt')).toBe(true);
    expect(matchesGlob('sub/a.txt', '*.txt')).toBe(false);
  });

  test('** crosses separators and matches zero segments', () => {
    expect(matchesGlob('a.mp4', '**/*.mp4')).toBe(true);
    expect(matchesGlob('x/y/a.mp4', '**/*.mp4')).toBe(true);
    expect(matchesGlob('x/y/a.wav', '**/*.mp4')).toBe(false);
  });

  test('? matches exactly one non-separator character', () => {
    expect(matchesGlob('a1.txt', 'a?.txt')).toBe(true);
    expect(matchesGlob('a12.txt', 'a?.txt')).toBe(false);
    expect(matchesGlob('a/1.txt', 'a?1.txt')).toBe(false);
  });

  test('brace alternation', () => {
    expect(matchesGlob('x.png', '*.{png,jpg}')).toBe(true);
    expect(matchesGlob('x.jpg', '*.{png,jpg}')).toBe(true);
    expect(matchesGlob('x.gif', '*.{png,jpg}')).toBe(false);
  });

  test('character classes including negation', () => {
    expect(matchesGlob('a.txt', '[ab].txt')).toBe(true);
    expect(matchesGlob('c.txt', '[ab].txt')).toBe(false);
    expect(matchesGlob('c.txt', '[!ab].txt')).toBe(true);
  });

  test('trailing slash means the directory and everything under it', () => {
    expect(matchesGlob('node_modules/x/y.js', 'node_modules/')).toBe(true);
    expect(matchesGlob('node_modules', 'node_modules/')).toBe(false);
  });

  test('dots in the pattern are literal, not regex wildcards', () => {
    expect(matchesGlob('axtxt', '*.txt')).toBe(false);
  });

  test('backslash separators are normalised', () => {
    expect(matchesGlob('sub\\a.txt', 'sub/*.txt')).toBe(true);
  });

  test('unterminated brace is treated literally, not as match-everything', () => {
    expect(globToRegExp('{abc').source).toContain('\\{');
    expect(matchesGlob('anything', '{abc')).toBe(false);
  });

  test('unicode and spaces in filenames', () => {
    expect(matchesGlob('Пример файл.txt', '*.txt')).toBe(true);
    expect(matchesGlob('データ/音声.wav', '**/*.wav')).toBe(true);
  });
});

describe('selects()', () => {
  test('empty include means everything', () => {
    expect(selects('a.txt', [], [])).toBe(true);
  });

  test('exclude beats include', () => {
    expect(selects('a.txt', ['*.txt'], ['a.*'])).toBe(false);
  });

  test('include restricts', () => {
    expect(selects('a.wav', ['*.txt'], [])).toBe(false);
    expect(selects('a.txt', ['*.txt'], [])).toBe(true);
  });

  // Positive control: the filter must be shown to ADD rows back, not only hide them.
  test('positive control — removing the include filter admits a previously rejected file', () => {
    const withFilter = selects('a.wav', ['*.txt'], []);
    const withoutFilter = selects('a.wav', [], []);
    expect(withFilter).toBe(false);
    expect(withoutFilter).toBe(true);
  });
});
