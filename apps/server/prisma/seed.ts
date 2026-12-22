import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Word pairs are chosen so the two words are close enough that a vague clue
 * fits both — that similarity is what makes the game work. Prefer adding a few
 * good pairs over many obvious ones.
 *
 * Idempotent: re-running updates nothing and inserts only what is missing, so
 * it is safe to run against a database that already has games in it.
 */

const connectionString = process.env['DATABASE_URL'];
if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const CATEGORIES = [
  { id: 'animals', nameEn: 'Animals', nameVi: 'Động vật' },
  { id: 'food', nameEn: 'Food & Drinks', nameVi: 'Đồ ăn & Thức uống' },
  { id: 'tech', nameEn: 'Technology', nameVi: 'Công nghệ' },
  { id: 'travel', nameEn: 'Travel', nameVi: 'Du lịch' },
  { id: 'sports', nameEn: 'Sports', nameVi: 'Thể thao' },
  { id: 'jobs', nameEn: 'Jobs', nameVi: 'Nghề nghiệp' },
  { id: 'objects', nameEn: 'Objects', nameVi: 'Đồ vật' },
  { id: 'vn', nameEn: 'Vietnamese Culture', nameVi: 'Văn hoá Việt' },
];

type Pair = [categoryId: string, lang: 'vi' | 'en', civilian: string, undercover: string];

const PAIRS: Pair[] = [
  // Vietnamese -------------------------------------------------------------
  ['animals', 'vi', 'Mèo', 'Chó'],
  ['animals', 'vi', 'Hổ', 'Sư tử'],
  ['animals', 'vi', 'Cá heo', 'Cá voi'],
  ['animals', 'vi', 'Gà', 'Vịt'],
  ['animals', 'vi', 'Ong', 'Ruồi'],
  ['animals', 'vi', 'Rùa', 'Ốc sên'],
  ['animals', 'vi', 'Chim sẻ', 'Chim bồ câu'],
  ['animals', 'vi', 'Trâu', 'Bò'],
  ['animals', 'vi', 'Chuột', 'Sóc'],
  ['animals', 'vi', 'Cá sấu', 'Thằn lằn'],
  ['food', 'vi', 'Phở', 'Bún bò'],
  ['food', 'vi', 'Bánh mì', 'Bánh bao'],
  ['food', 'vi', 'Cà phê sữa', 'Trà sữa'],
  ['food', 'vi', 'Cơm tấm', 'Cơm chiên'],
  ['food', 'vi', 'Nem rán', 'Chả giò'],
  ['food', 'vi', 'Bánh xèo', 'Bánh khọt'],
  ['food', 'vi', 'Chè', 'Sữa chua'],
  ['food', 'vi', 'Nước mắm', 'Nước tương'],
  ['food', 'vi', 'Kem', 'Sữa chua đá'],
  ['food', 'vi', 'Bia', 'Rượu'],
  ['food', 'vi', 'Pizza', 'Hamburger'],
  ['food', 'vi', 'Mì tôm', 'Miến'],
  ['tech', 'vi', 'Laptop', 'Máy tính bảng'],
  ['tech', 'vi', 'Điện thoại', 'Đồng hồ thông minh'],
  ['tech', 'vi', 'Facebook', 'Instagram'],
  ['tech', 'vi', 'Tai nghe', 'Loa'],
  ['tech', 'vi', 'Chuột máy tính', 'Bàn phím'],
  ['tech', 'vi', 'Youtube', 'TikTok'],
  ['tech', 'vi', 'Zalo', 'Messenger'],
  ['tech', 'vi', 'Máy ảnh', 'Máy quay phim'],
  ['travel', 'vi', 'Núi', 'Biển'],
  ['travel', 'vi', 'Đà Lạt', 'Sa Pa'],
  ['travel', 'vi', 'Hà Nội', 'Sài Gòn'],
  ['travel', 'vi', 'Khách sạn', 'Nhà nghỉ'],
  ['travel', 'vi', 'Máy bay', 'Tàu hoả'],
  ['travel', 'vi', 'Vali', 'Ba lô'],
  ['travel', 'vi', 'Hộ chiếu', 'Chứng minh thư'],
  ['travel', 'vi', 'Cắm trại', 'Dã ngoại'],
  ['sports', 'vi', 'Bóng đá', 'Bóng rổ'],
  ['sports', 'vi', 'Cầu lông', 'Tennis'],
  ['sports', 'vi', 'Bơi lội', 'Lặn'],
  ['sports', 'vi', 'Chạy bộ', 'Đi bộ'],
  ['sports', 'vi', 'Yoga', 'Thiền'],
  ['sports', 'vi', 'Cờ vua', 'Cờ tướng'],
  ['sports', 'vi', 'Bóng bàn', 'Bi-a'],
  ['jobs', 'vi', 'Bác sĩ', 'Y tá'],
  ['jobs', 'vi', 'Giáo viên', 'Gia sư'],
  ['jobs', 'vi', 'Công an', 'Bảo vệ'],
  ['jobs', 'vi', 'Đầu bếp', 'Phục vụ'],
  ['jobs', 'vi', 'Ca sĩ', 'Rapper'],
  ['jobs', 'vi', 'Lập trình viên', 'Nhà thiết kế'],
  ['jobs', 'vi', 'Shipper', 'Tài xế taxi'],
  ['jobs', 'vi', 'Luật sư', 'Thẩm phán'],
  ['objects', 'vi', 'Ô', 'Nón lá'],
  ['objects', 'vi', 'Gương', 'Cửa sổ'],
  ['objects', 'vi', 'Chổi', 'Cây lau nhà'],
  ['objects', 'vi', 'Quạt', 'Điều hoà'],
  ['objects', 'vi', 'Bút chì', 'Bút bi'],
  ['objects', 'vi', 'Chìa khoá', 'Thẻ từ'],
  ['objects', 'vi', 'Gối', 'Chăn'],
  ['objects', 'vi', 'Dép', 'Giày'],
  ['vn', 'vi', 'Tết', 'Trung thu'],
  ['vn', 'vi', 'Lì xì', 'Quà sinh nhật'],
  ['vn', 'vi', 'Bánh chưng', 'Bánh tét'],
  ['vn', 'vi', 'Áo dài', 'Áo bà ba'],
  ['vn', 'vi', 'Xe máy', 'Xe đạp'],
  ['vn', 'vi', 'Karaoke', 'Hát chèo'],
  ['vn', 'vi', 'Cà phê vỉa hè', 'Trà đá vỉa hè'],
  ['vn', 'vi', 'Chợ', 'Siêu thị'],
  ['vn', 'vi', 'Đám cưới', 'Đám giỗ'],
  ['vn', 'vi', 'Múa lân', 'Múa rối nước'],

  // English ----------------------------------------------------------------
  ['animals', 'en', 'Cat', 'Dog'],
  ['animals', 'en', 'Tiger', 'Lion'],
  ['animals', 'en', 'Dolphin', 'Whale'],
  ['animals', 'en', 'Turtle', 'Snail'],
  ['animals', 'en', 'Bee', 'Wasp'],
  ['animals', 'en', 'Crow', 'Pigeon'],
  ['animals', 'en', 'Horse', 'Donkey'],
  ['animals', 'en', 'Frog', 'Toad'],
  ['food', 'en', 'Pizza', 'Hamburger'],
  ['food', 'en', 'Coffee', 'Tea'],
  ['food', 'en', 'Ice cream', 'Yoghurt'],
  ['food', 'en', 'Pancake', 'Waffle'],
  ['food', 'en', 'Noodles', 'Spaghetti'],
  ['food', 'en', 'Beer', 'Wine'],
  ['food', 'en', 'Sandwich', 'Wrap'],
  ['food', 'en', 'Donut', 'Bagel'],
  ['tech', 'en', 'Laptop', 'Tablet'],
  ['tech', 'en', 'Headphones', 'Speaker'],
  ['tech', 'en', 'Keyboard', 'Mouse'],
  ['tech', 'en', 'Instagram', 'TikTok'],
  ['tech', 'en', 'Email', 'Text message'],
  ['tech', 'en', 'Camera', 'Binoculars'],
  ['travel', 'en', 'Mountain', 'Beach'],
  ['travel', 'en', 'Hotel', 'Hostel'],
  ['travel', 'en', 'Airplane', 'Train'],
  ['travel', 'en', 'Suitcase', 'Backpack'],
  ['travel', 'en', 'Passport', 'Driving licence'],
  ['travel', 'en', 'Map', 'Compass'],
  ['sports', 'en', 'Football', 'Basketball'],
  ['sports', 'en', 'Tennis', 'Badminton'],
  ['sports', 'en', 'Swimming', 'Diving'],
  ['sports', 'en', 'Chess', 'Checkers'],
  ['sports', 'en', 'Boxing', 'Wrestling'],
  ['sports', 'en', 'Marathon', 'Sprint'],
  ['jobs', 'en', 'Doctor', 'Nurse'],
  ['jobs', 'en', 'Teacher', 'Tutor'],
  ['jobs', 'en', 'Chef', 'Waiter'],
  ['jobs', 'en', 'Singer', 'Rapper'],
  ['jobs', 'en', 'Programmer', 'Designer'],
  ['jobs', 'en', 'Pilot', 'Flight attendant'],
  ['objects', 'en', 'Umbrella', 'Raincoat'],
  ['objects', 'en', 'Mirror', 'Window'],
  ['objects', 'en', 'Pencil', 'Pen'],
  ['objects', 'en', 'Fan', 'Air conditioner'],
  ['objects', 'en', 'Pillow', 'Blanket'],
  ['objects', 'en', 'Candle', 'Lamp'],
];

async function main(): Promise<void> {
  for (const category of CATEGORIES) {
    await db.wordCategory.upsert({
      where: { id: category.id },
      update: { nameEn: category.nameEn, nameVi: category.nameVi },
      create: category,
    });
  }

  const { count } = await db.wordPair.createMany({
    data: PAIRS.map(([categoryId, lang, civilian, undercover]) => ({
      categoryId,
      lang,
      civilian,
      undercover,
    })),
    // Relies on the @@unique([lang, civilian, undercover]) index.
    skipDuplicates: true,
  });

  const total = await db.wordPair.count();
  console.log(
    `[seed] ${CATEGORIES.length} categories, ${count} new pairs inserted, ${total} total.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('[seed] failed', error);
    process.exitCode = 1;
  })
  .finally(() => void db.$disconnect());
