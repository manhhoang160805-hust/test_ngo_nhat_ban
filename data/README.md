# Học liệu trong ngõ

Sửa các tệp JSON UTF-8 trong thư mục này. Khi chạy qua máy chủ, ứng dụng đọc trực tiếp `vocab.json`, `scene.json`, `kanji.json`, `grammar.json`, `trail.json`, `dialogues.json`, `village.json` và `villageDialogues.json`. Chạy `node tools/pack.mjs` rồi `node tools/check.mjs` từ thư mục gốc để cập nhật và kiểm tra bản ngoại tuyến. Không sửa dữ liệu nhúng trong `AfterRain.html`.

## Từ vựng

`vocab.json` là một mảng. Mỗi phần tử tạo một thẻ từ.

| Trường | Quy ước |
| --- | --- |
| `id` | Chuỗi duy nhất, ổn định, dùng để liên kết với vật thể |
| `spelling` | Cách viết thông dụng, dùng cho tiêu đề. Giọng đọc dùng `speech` nếu có hoặc `kana` |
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

## Sách và sổ tay

- Trong `vocab.json`, `openJlptId` chỉ mục từ nguồn và `jmdictId` là tham chiếu từ điển nếu có. `relatedIds` liên kết các từ cùng ngữ cảnh. Từ chỉ có trong sách có `sceneTags: []`.
- `kanji.json` chứa `char`, `onyomi[]`, `kunyomi[]`, `hanViet`, `strokes`, `meaningVi`, `jlpt`, `reviewed` và `words[]` gồm 2–3 mã từ có chứa chữ đó.
- `grammar.json` chứa `id`, `pattern`, `structure`, `explainVi`, `reviewed`, `examples[]`. Mỗi ví dụ gồm `ja`, `ruby`, `kana`, `vi`, `reviewed`, `vocabIds[]` dùng để liên kết với cảnh theo cả hai chiều.
- Sổ tay lưu các ID đã tra trong `after-rain.notebook.v1` ở localStorage, tách theo trình duyệt và địa chỉ. Đổi ID có thể làm mất liên kết tới bài đã xem.
- `trail.json` chứa `bench` (ID đồ vật), `views` (tọa độ z, u, độ cao mắt, góc ngang và dọc theo radian), `collectCount`, `stages` (mã, tên, mô tả, huy hiệu, XP, danh sách bước), `fill` và `phrases`. Mỗi mục cần người kiểm có `reviewed: false`. Bài điền dùng `grammarId` và chỉ số ví dụ bắt đầu từ 0. Câu khuyết phải khôi phục đúng câu gốc khi điền đáp án. Với bài chọn câu, `answer` là chỉ số đáp án trước khi đảo thứ tự.
- Bước trong màn gồm `collect`, hoặc `mode:id`. Các chế độ `look`, `listen`, `locate`, `meaning`, `reading` dùng mã từ, `kanji` dùng chữ Hán, `fill` và `phrase` dùng mã bài tập. Giữ nguyên mã và thứ tự bước khi cập nhật một màn đã phát hành. Tiến trình `after-rain.journey.v1` lưu số bước qua từng màn, ID vật đã tìm và thẻ ôn (hộp, hạn ôn theo mili giây, số lần sai). Không lưu bản sao nội dung bài học.

## Hội thoại

`dialogues.json` có hai mảng. Mỗi bản ghi trong `residents` có `id`, `name`, `role`, tọa độ dọc ngõ `z`, độ lệch ngang `u`, chiều cao theo mét `height`, kiểu nhân vật `style` (scarf, camera, apron) và trạng thái duyệt. `dialogs` chứa `id`, `npc` liên kết tới cư dân, `title`, `reviewed` và danh sách `nodes`. Để thêm cuộc trò chuyện cho nhân vật có sẵn, thêm một mục vào `dialogs`. Để đưa vào hành trình, thêm bước `talk:id` trong `trail.json`.

- Nút đầu là lời mở đầu. Mỗi nút có `id`, `lineJa`, `lineRuby` theo cú pháp của thẻ từ, `lineKana` cho giọng đọc, `lineVi`, `vocabIds`, `grammarIds`, `choices` và `reviewed`. Dùng `goalVi` để mô tả nhiệm vụ, `view` và `focusId` để chỉ vật có sẵn trong cảnh.
- Câu đáp có `textJa`, `ruby`, `textVi`, `next`, `correct`, `feedbackVi`, `vocabIds`, `grammarIds` và `reviewed`. `next` là ID nút đích. Với câu đúng, `null` kết thúc hội thoại. Với câu sai, `null` cho thử lại. Mảng cờ `set` ghi nhận lựa chọn đúng, `requires` yêu cầu đủ cờ, `excludes` ẩn câu nếu có một trong các cờ. Cờ chỉ tồn tại trong một lần nói chuyện.
- Để trả lời bằng vật, cho `choices` rỗng và dùng `task` gồm `objectId`, `view`, `next`, `feedbackVi`, `missVi`, các ID học liệu và trạng thái duyệt. Các nhiệm vụ ở ghế cập nhật cùng thẻ ôn với bài nghe tương ứng. Câu học và từ trong hội thoại được ghi vào sổ tay khi trả lời đúng, chữ Hán được ghi khi mở phần giải thích.
- Chạy `node tools/testDialogue.mjs` để kiểm tra đường đi, điều kiện, mã tham chiếu và phản hồi khi chọn sai. Chạy `node tools/testGame.mjs` để kiểm tra lịch ôn, tiến độ và câu hỏi độc lập với WebGL.

## Làng

- `village.json` khai báo `lots` theo tọa độ trên lưới gốc 4 × 4 và ngõ phía bắc, tâm `x, z` theo mét, `yaw` theo radian (0 hoặc π), `kind`, `open`, `labelJa`, `title`, `actor`, `stock`. Mỗi hàng bán có `id` tham chiếu từ điển và `price` theo yên trò chơi. `tags` ánh xạ đồ trong phòng sang từ. Nhãn ngoài phố dùng `scene.json`.
- `tasks` là danh sách có thứ tự. `from` là mã cửa hàng, `to` là địa chỉ nhận, `item` là mã từ của món hàng, `reward` là tiền công. Các câu trong `orders` dùng ký tự 〇 để đặt tên món. Chỉ một mẫu có `right: true`. Thứ tự lựa chọn được đảo khi mua.
- `villageDialogues.json` dùng cùng định dạng mảng kịch bản như `dialogs` ở trên. Mỗi mã `npc` phải khớp với `actor.id` và ID của một địa điểm mở cửa. Giữ mã ổn định khi bổ sung nội dung. Trạng thái `after-rain.village.v1` giữ số yên, số lượng theo ID, mã người đã quen, mã việc đã hoàn thành và mảng tùy chọn `emptyBatches` gồm ID các món đã hết mẻ. Save cũ thiếu mảng này vẫn đọc được.
- `inventoryIds` là danh sách ID vật phẩm có thể sở hữu. Khai báo tại đây trước khi bán vật phẩm mới. Giữ mã này khi gỡ hàng khỏi `stock` để người chơi vẫn dùng được đồ đã mua. Mỗi quầy tự định giá bằng `stock[].price`.
- Chỉ lò bánh có `counter`. `batch` định nghĩa món bán mỗi mẻ một chiếc. `unavailable` liệt kê món đã hết. Cả hai dùng `id` và `substituteId` tham chiếu từ vựng. Món thay thế phải có trên kệ của chính quầy. Điều kiện giao luôn theo `tasks[].item`.
- `counter.lines` có các bước `choose`, `offer`, `quoted`, `confirm`. Trong `choices`, `stages` quy định lúc hiện câu, `action` là `ask`, `order`, `retry` hoặc `decline`. Dùng `ja`, `vi`, `feedbackVi` cho đáp sai, `grammarId` khi có và `reviewed: false` cho nội dung mới. Các chỗ trống `{original}`, `{item}`, `{price}` lần lượt lấy món ban đầu, món thực sự đề nghị bán và giá của món đó. Chỉ bước xác nhận mới có thể ghi giao dịch. Xem `tools/testBakery.mjs`.
- Lượt 3 thêm một nhà có `spur: true`. Dùng chung tọa độ của `src/village/plan.js` cho lối đi, cổng, ghế và bản đồ. `visit` liên kết `id` nhiệm vụ phụ, `to` với chủ nhà, `item` với từ vựng, `ask` và `give` với hai kịch bản, cùng các gợi ý `searchVi`, `carryVi`, `doneVi`. Các trường `benchVi`, `talkVi`, `backVi` chỉ đường theo vị trí trong ngõ. Học liệu mới để `reviewed: false`.
- Trong `after-rain.village.v1`, trường tùy chọn `found` chứa `visit.id` khi đang mang sách. Khi trả xong, bỏ trường này và ghi `visit.to` vào `friends` cùng khoản thưởng làm quen một lần. Save cũ thiếu cả hai dấu hiệu sẽ bắt đầu ở bước tìm sách. `FoundBook` trong `scene.json` dùng thẻ `book`, nhặt bằng R, độc lập số sách đã mua và danh sách giao hàng. Chạy `node tools/check.mjs` để chạy cả `tools/testBranch.mjs` với cách nạp Three.js của dự án.
- `node tools/testVillage.mjs` kiểm tra đi qua cửa, đường giao nhau, số dư và giao đồ. `node tools/testDialogue.mjs` kiểm tra đường đi qua tất cả kịch bản của cả hai khu. Chạy đóng gói trước bộ kiểm tra đầy đủ.

Xem [SOURCES.md](SOURCES.md) trước khi nhập hoặc phát hành dữ liệu.
