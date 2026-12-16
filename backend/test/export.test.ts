import { crc32, inflateRawSync } from 'node:zlib';

import { addDays, todayIn } from '../src/lib/localTime.ts';
import { asOwner, COURT, CUSTOMER, startApp, type Harness, type OwnerApi } from './support/harness.ts';

/** Everything a facility has, as a ZIP of CSV files: all of it, only its own, and also after its plan has ended. */

const day = addDays(todayIn('America/Chicago'), 1);
const slot = (courtId: string, hour: number) => ({ courtId, startAt: `${day}T${hour}:00:00`, endAt: `${day}T${hour + 1}:00:00` });

let t: Harness;
beforeAll(async () => {
  t = await startApp();
});
beforeEach(() => t.empty());
afterAll(() => t.stop());

/** Reads an archive the way other programs do: from the directory at its end. */
function unzip(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const files: Record<string, string> = {};
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const [crc, packed, size, length, from] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + length);
    const start = from + 30 + zip.readUInt16LE(from + 26) + zip.readUInt16LE(from + 28);
    const content = inflateRawSync(zip.subarray(start, start + packed));
    expect([name, content.length, crc32(content)]).toEqual([name, size, crc]);
    files[name] = content.toString('utf8');
    at += 46 + length;
  }
  return files;
}
const exported = async (owner: OwnerApi) => {
  const response = await owner.try('GET', '/api/export');
  expect(response.status).toBe(200);
  return { files: unzip(response.bytes), headers: response.headers };
};
const lines = (csv: string) => csv.replace('\uFEFF', '').trimEnd().split('\r\n');

type Entity = { id: string };
/** One of everything, with words that can be recognised. */
async function fill(owner: OwnerApi, mark: string, phone: string) {
  await owner.patch('/api/facility', { address: `${mark} Street` });
  const dear = (await owner.post<Entity>('/api/courts', { ...COURT, name: `${mark} court`, hourlyRate: 100 })).id;
  const cheap = (await owner.post<Entity>('/api/courts', { ...COURT, name: `${mark} garden`, hourlyRate: 80 })).id;
  await owner.post('/api/pricing/rules', { name: `${mark} peak`, courtId: dear, weekdays: [1, 2], startTime: '22:00', endTime: '23:00', hourlyRate: 64, active: true });
  await owner.post('/api/pricing/discounts', { name: `${mark} students`, code: 'STU10', kind: 'PERCENT', value: 10, courtIds: [dear], validFrom: day, weekdays: [], active: true });
  const customer = (await owner.post<Entity>('/api/customers', { name: `${mark} "Jim", O'Neil`, phone, email: `${mark.toLowerCase()}@player.example`, note: `${mark} note\nsecond line` })).id;
  const { id } = await owner.post<Entity>('/api/bookings', { ...slot(dear, 10), customerId: customer, notes: `=HYPERLINK("http://evil.example","${mark}")` });
  await owner.post('/api/payments', { bookingId: id, amount: 100, method: 'BANK_TRANSFER', note: `${mark} deposit` });
  await owner.post(`/api/bookings/${id}/reschedule`, slot(cheap, 10), 200);
  await owner.post(`/api/bookings/${id}/refunds`, { amount: 5, method: 'CASH' });
  await owner.post(`/api/bookings/${id}/credits`, { amount: 15, agreed: true });
  const next = await owner.post<Entity>('/api/bookings', { ...slot(cheap, 12), customerId: customer });
  await owner.post(`/api/bookings/${next.id}/credit-payments`, { amount: 10 });
}

test('has every kind of record, in files a spreadsheet opens', async () => {
  const jo = await asOwner(t, 'jo@riverside.example');
  await fill(jo, 'Alpha', '+1 (512) 555-0110');
  const { files, headers } = await exported(jo);

  expect(headers['content-type']).toBe('application/zip');
  expect(headers['content-disposition']).toBe(`attachment; filename=sportvenue-riverside-padel-${todayIn('America/Chicago')}.zip`);
  expect(Object.keys(files)).toEqual(['facility.csv', 'courts.csv', 'special-rates.csv', 'discounts.csv', 'price-history.csv', 'customers.csv', 'customer-notes.csv', 'bookings.csv', 'booking-history.csv', 'payments.csv', 'refunds-and-credits.csv', 'customer-credit.csv']);
  for (const [name, content] of Object.entries(files)) expect([name, content.startsWith('\uFEFF'), lines(content).length > 1]).toEqual([name, true, true]);

  expect(lines(files['facility.csv']!)).toEqual(expect.arrayContaining(['Name,Riverside Padel', 'Address,Alpha Street', 'Open on Monday,08:00 - 22:00']));
  expect(lines(files['customers.csv']!)[1]).toMatch(/^"Alpha ""Jim"", O'Neil",\+1 \(512\) 555-0110,alpha@player\.example,Active,No,,,,,5,\d{4}-\d\d-\d\d \d\d:\d\d$/);
  expect(files['customer-notes.csv']).toContain('"Alpha note\nsecond line"');
  const [header, first, second] = lines(files['bookings.csv']!);
  expect(header).toBe('Booking,Customer,Phone,Court,Start,End,Status,Price,Discount,Discount name,Total,Paid,Given back,Kept as credit,Due back,Still to pay,Notes,Cancellation reason,Booked');
  expect(first).toContain(`Alpha garden,${day} 10:00,${day} 11:00,Confirmed,80,0,,80,100,5,15,0,0,`);
  // Text that a spreadsheet would run as a formula is kept as text.
  expect(first).toContain(`"'=HYPERLINK(""http://evil.example"",""Alpha"")"`);
  expect(second).toContain('80,10,0,0,0,70');
  expect(lines(files['payments.csv']!)).toEqual([expect.anything(), expect.stringMatching(/^RP-1001,.*,100,Bank transfer,.*,Alpha deposit,Maria Lopez$/), expect.stringMatching(/^RP-1002,.*,10,Customer credit,.*,,Maria Lopez$/)]);
  expect(files['refunds-and-credits.csv']).toMatch(/Due back,20,[\s\S]*Given back,5,Cash[\s\S]*Kept as credit,15,/);
  expect(lines(files['customer-credit.csv']!)[1]).toMatch(/,RP-1001,15,10,5,RP-1002,/);
  expect(files['booking-history.csv']).toContain('$15 kept as customer credit');
});

test("never has anything of another owner, and needs to be signed in", async () => {
  const [jo, sam] = [await asOwner(t, 'jo@riverside.example'), await asOwner(t, 'sam@hilltop.example')];
  await fill(jo, 'Alpha', '5125550110');
  await fill(sam, 'Omega', '5125550111');
  for (const [owner, own, other] of [[jo, 'Alpha', 'Omega'], [sam, 'Omega', 'Alpha']] as const) {
    const all = Object.values((await exported(owner)).files).join('\n');
    expect(all).toContain(own);
    expect(all.toLowerCase()).not.toContain(other.toLowerCase());
  }
  // Nothing in the address changes whose data it is.
  const { rows } = await t.owner.query<{ id: string }>(`select id from facilities where address = 'Omega Street'`);
  const response = await jo.try('GET', `/api/export?facilityId=${rows[0]!.id}&facility_id=${rows[0]!.id}`);
  expect(Object.values(unzip(response.bytes)).join()).not.toContain('Omega');
  expect((await t.get('/api/export')).status).toBe(401);
});

test('works after a trial or a plan has ended, with everything in it', async () => {
  await t.decide(`update plans set approved = true`);
  const jo = await asOwner(t, 'jo@riverside.example');
  await fill(jo, 'Alpha', '5125550110');
  const before = (await exported(jo)).files;
  for (const status of ['TRIALING', 'ACTIVE', 'CANCELLED']) {
    await t.decide(`update subscriptions set status = $1::subscription_status, renews_on = current_date - 60`, [status]);
    expect((await jo.try('POST', '/api/customers', CUSTOMER)).status).toBe(403);
    expect((await exported(jo)).files).toEqual(before);
  }
});

test('an empty facility gets files with only their headings', async () => {
  const { files } = await exported(await asOwner(t, 'jo@riverside.example'));
  expect(lines(files['bookings.csv']!)).toHaveLength(1);
  expect(lines(files['facility.csv']!).length).toBeGreaterThan(20);
});

test('long tables are read in pieces, without losing or repeating a row, also when many share a moment', async () => {
  const jo = await asOwner(t, 'jo@riverside.example');
  const court = (await jo.post<Entity>('/api/courts', COURT)).id;
  await jo.post('/api/customers', CUSTOMER);
  // 4,500 bookings on 1,500 start times; 4,500 payments, all in the same microsecond.
  await t.owner.query(`insert into courts (facility_id, name, sport, indoor, hourly_rate, slot_minutes) select facility_id, 'Extra ' || g, 'Padel', true, 48, 60 from courts, generate_series(1, 2) g where id = $1`, [court]);
  await t.owner.query(`insert into bookings (facility_id, reference, court_id, customer_id, start_at, end_at, status, price, amount_paid) select c.facility_id, 'B-' || row_number() over (), c.id, (select id from customers), timestamp '2020-01-01' + d * interval '1 day' + interval '10 hours', timestamp '2020-01-01' + d * interval '1 day' + interval '11 hours', 'COMPLETED', 48, 48 from courts c, generate_series(1, 1500) d`);
  await t.owner.query(`insert into payments (facility_id, booking_id, customer_id, amount, method, recorded_by) select facility_id, id, customer_id, 48, 'CASH', 'x' from bookings`);
  const { files } = await exported(jo);
  for (const name of ['bookings.csv', 'payments.csv']) {
    const references = lines(files[name]!).slice(1).map((l) => l.split(',')[0]);
    expect([name, references.length, new Set(references).size]).toEqual([name, 4500, 4500]);
  }
});

test('not more than ten times an hour', async () => {
  const jo = await asOwner(t, 'jo@riverside.example');
  for (let i = 0; i < 10; i++) expect((await jo.try('GET', '/api/export')).status).toBe(200);
  expect((await jo.try('GET', '/api/export')).status).toBe(429);
});
