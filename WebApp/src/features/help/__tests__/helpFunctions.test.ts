import { allowsFuture, DATA_TOPICS, datePresets, HELP_MODULES } from '../helpFunctions';
import { HELP_TOPICS } from '../helpTopics';

describe('Questions About: areas', () => {
  it('are the five areas, each with records to look up and how-tos', () => {
    expect(HELP_MODULES.map((m) => m.label)).toEqual(['Payments', 'Bookings', 'Courts', 'Pricing', 'Customers']);
    const data = new Set(DATA_TOPICS.map((t) => t.id));
    const howTo = new Set(HELP_TOPICS.map((t) => t.id));
    for (const m of HELP_MODULES) {
      expect(m.questions.some((q) => data.has(q))).toBe(true);
      expect(m.questions.some((q) => howTo.has(q))).toBe(true);
      for (const q of m.questions) expect(data.has(q) || howTo.has(q)).toBe(true);
    }
  });

  it('leave no question out', () => {
    const listed = new Set(HELP_MODULES.flatMap((m) => m.questions));
    for (const t of [...DATA_TOPICS, ...HELP_TOPICS]) expect(listed.has(t.id)).toBe(true);
  });
});

const byName = (today: string, future = false) => Object.fromEntries(datePresets(today, future).map((r) => [r.label.split(' · ')[0], [r.startDate, r.endDate]]));

describe('help date quick picks', () => {
  it('cover the usual periods in the facility calendar, weeks starting on Monday', () => {
    // Friday, Nov 27 2026
    expect(byName('2026-11-27')).toEqual({
      Today: ['2026-11-27', '2026-11-27'],
      Yesterday: ['2026-11-26', '2026-11-26'],
      'This week': ['2026-11-23', '2026-11-27'],
      'Last week': ['2026-11-16', '2026-11-22'],
      'This month': ['2026-11-01', '2026-11-27'],
      'Last month': ['2026-10-01', '2026-10-31'],
    });
  });

  it('handle month and year edges', () => {
    expect(byName('2026-03-01')['Last month']).toEqual(['2026-02-01', '2026-02-28']);
    expect(byName('2027-01-01')['Last month']).toEqual(['2026-12-01', '2026-12-31']);
    expect(byName('2026-11-23')['This week']).toEqual(['2026-11-23', '2026-11-23']);
  });

  it('offer days ahead only where they make sense (bookings)', () => {
    expect(byName('2026-11-27', true)).toMatchObject({ Tomorrow: ['2026-11-28', '2026-11-28'], 'Next 7 days': ['2026-11-27', '2026-12-03'] });
    expect(DATA_TOPICS.filter((t) => allowsFuture(t.id)).map((t) => t.id)).toEqual(['bookings']);
  });
});
