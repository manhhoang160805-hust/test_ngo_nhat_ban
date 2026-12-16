# Học liệu trong ngõ

Sửa các tệp JSON UTF-8 trong thư mục này. Khi chạy qua máy chủ, ứng dụng đọc trực tiếp `vocab.json` và `scene.json`. Chạy `node tools/pack.mjs` rồi `node tools/check.mjs` từ thư mục gốc để cập nhật và kiểm tra bản ngoại tuyến. Không sửa dữ liệu nhúng trong `AfterRain.html`.

## Từ vựng

`vocab.json` là một mảng. Mỗi phần tử tạo một thẻ từ.

| Trường | Quy ước |
| --- | --- |
| `id` | Chuỗi duy nhất, ổn định, dùng để liên kết với vật thể |
| `spelling` | Cách viết thông dụng, dùng cho tiêu đề và giọng đọc |
| `kanji` | Cách viết có chữ Hán, gồm cả phần kana đi kèm. Chuỗi rỗng nếu chỉ viết bằng kana |
| `kana`, `romaji` | Cách đọc bằng hiragana và phiên âm Latinh. Từ mượn vẫn giữ katakana trong `spelling` |
| `ruby` | Tùy chọn. Đặt cách đọc trong ngoặc vuông sau cụm chữ Hán. Cần trường này nếu từ trộn kanji với kana. Với từ thuần kanji, thẻ tự ghép `kanji` và `kana` |
| `meaningVi`, `meaningEn`, `pos` | Nghĩa tiếng Việt, nghĩa tiếng Anh và từ loại bằng tiếng Việt |
| `jlpt` | `"N5"` nếu tạm xếp vào nhóm cơ bản. `null` cho thẻ mở rộng theo cảnh |
| `example` | Một đối tượng với `ja` là câu gốc, `ruby` là câu có chỉ dẫn cách đọc, `kana` là toàn câu bằng hiragana và `vi` là bản dịch |
| `sceneTags` | Các tên hoặc quy tắc ánh xạ tương ứng trong `scene.json` để tra ngược |
| `reviewed` | Luôn khởi tạo bằng `false`. Chỉ chuyển sang `true` khi người hiệu đính đã duyệt cả thẻ và ví dụ |

Trình hiển thị dựng thẻ HTML `ruby` và `rt` bằng các nút văn bản. Không đưa HTML vào dữ liệu. Dòng có chú âm sau khi bỏ phần ngoặc phải giống câu gốc. Xem các mục `tea` và `puddle` để biết cách giữ kana nằm ngoài phần chú âm.

## Ánh xạ vật thể

`scene.json` chứa đối tượng `meshes`. Mỗi khóa là tên mesh hoặc nhóm Three.js. Giá trị có `vocabId` trỏ đến một `id` trong kho từ. Có thể thêm `"pickup": true` cho món đồ cầm được.

- Ưu tiên tên chính xác, sau đó chọn tiền tố dài nhất có dấu `*` ở cuối. Nhóm con thừa kế nhãn từ nhóm cha nếu chưa có nhãn riêng.
- Khi đổi ánh xạ, cập nhật cả `sceneTags` của các từ liên quan. Vật thể cố định đã gộp lưới dùng các khoảng mặt tam giác lưu trong `userData.sources`.
- `WetPatch` là tên quy ước cho điểm chạm mặt đường mà hàm kiểm tra vũng nước của cảnh xác nhận đang ngập.
- Chỉ bật cầm lên cho nhóm độc lập có tâm xoay ở giữa vật, gồm các mesh con trực tiếp đã áp dụng biến đổi cục bộ vào hình học. Không bật cho một vùng trong lưới gộp. Các nút trên ghế lấy danh sách từ những nhóm cầm được.

## Các tệp dự trữ

Giai đoạn 1 để trống ba mảng bên dưới. Chưa có bài học hay chức năng điều khiển tương ứng. Mỗi bản ghi học liệu mới đều phải có `reviewed: false` trước khi được duyệt.

- `kanji.json` dự kiến có `char`, `onyomi[]`, `kunyomi[]`, `hanViet`, `strokes`, `meaningVi`, `words[]` tham chiếu mã từ.
- `grammar.json` dự kiến có `id`, `pattern`, `structure`, `explainVi`, `examples[]` với câu gốc, cách đọc, bản dịch và mã từ liên quan.
- `dialogues.json` dự kiến có `id`, `npc`, `nodes[]`. Mỗi nút có `id`, `lineJa`, `lineKana`, `lineVi`, `choices[]`. Mỗi lựa chọn chứa `textJa`, `textVi`, `next`, `correct`, `feedbackVi`, `vocabIds`, `grammarIds` và điều kiện nếu cần.

Xem [SOURCES.md](SOURCES.md) trước khi nhập hoặc phát hành dữ liệu.
