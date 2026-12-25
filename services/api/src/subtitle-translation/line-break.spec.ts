// A bad break never fails anything; it only reads badly on screen for the whole
// film.
import { breakLine } from './line-break';

describe('breakLine', () => {
  it('prefers a sentence end near the middle over the exact middle', () => {
    expect(breakLine('No sé qué decirte. Mejor hablamos otro día.')).toEqual([
      'No sé qué decirte.',
      'Mejor hablamos otro día.',
    ]);
  });

  it('breaks at the word nearest the middle', () => {
    expect(breakLine('Mañana iremos temprano hasta allá')).toEqual([
      'Mañana iremos',
      'temprano hasta allá',
    ]);
  });

  it('does not leave an article or preposition dangling', () => {
    const [first] = breakLine('Quiero que vengas a la fiesta conmigo');

    expect(first).toBe('Quiero que vengas');
  });

  it('keeps one word on one line', () => {
    expect(breakLine('Anticonstitucionalmente')).toEqual([
      'Anticonstitucionalmente',
    ]);
  });
});
