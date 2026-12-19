# Nguồn và tình trạng hiệu đính

## Từ vựng, Kanji và ngữ pháp

Học liệu phái sinh từ [OpenJLPT](https://github.com/evanclan/OpenJLPT) được phân phối theo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Khi sử dụng lại, ghi công các bên dưới, nêu rõ thay đổi và chia sẻ học liệu phái sinh theo cùng giấy phép. Xem [thông báo nguồn](https://github.com/evanclan/OpenJLPT/blob/main/NOTICE.md). Phạm vi này áp dụng cho dữ liệu học tập. Các thư viện có giấy phép riêng.

- [Bộ từ vựng N5 của OpenJLPT](https://github.com/evanclan/OpenJLPT/blob/main/data/json/vocab/n5.json), Git blob `21f6716f635a457db42999224c5ed42640a2e7bd`. Giữ 674 mã nguồn, tích hợp các từ trùng với cảnh, điều chỉnh một số cách viết, từ loại và nghĩa Anh, thêm chú âm, nghĩa Việt, quan hệ ngữ cảnh và ví dụ mới.
- [Jonathan Waller](https://www.tanos.co.uk/jlpt/) cung cấp danh sách phân cấp và nghĩa Anh gốc theo CC BY. [JMdict](https://www.edrdg.org/jmdict/j_jmdict.html) và [KANJIDIC2](https://www.edrdg.org/wiki/KANJIDIC_Project.html) thuộc Electronic Dictionary Research and Development Group (EDRDG), [giấy phép](https://www.edrdg.org/edrdg/licence.html). OpenJLPT còn sử dụng [Tatoeba](https://tatoeba.org/), CC BY 2.0 FR. Bộ ví dụ tiếng Nhật và bản dịch trong trò chơi do AI soạn riêng, không nhập câu Tatoeba.
- Đối chiếu danh sách chữ Hán với [Nihongo Master](https://www.nihongomaster.com/jlpt-n5-kanji-list), [Nihongo Kanji](https://en.nihongokanji.com/649/) và [OpenJLPT](https://github.com/evanclan/OpenJLPT/blob/main/data/json/kanji/n5.json). Âm Hán Việt, cách đọc, số nét, từ minh họa và 43 mẫu ngữ pháp là bản nháp cần duyệt.
- 37 thẻ đầu của cảnh và các nội dung bổ sung do AI biên soạn. Không có xác nhận chính thức về phạm vi N5. Xem [FAQ của JLPT](https://www.jlpt.jp/e/faq/). Tất cả mục học và ví dụ đều đang ở trạng thái `reviewed: false`.
- `scene.json` là cấu hình kỹ thuật. Phát âm dùng Web Speech API với giọng tiếng Nhật của thiết bị, đôi khi cần mạng.

## Người hiệu đính cần kiểm tra

Đối chiếu từng thẻ với vật được trỏ, cách viết thường dùng, nghĩa theo ngữ cảnh, trường âm, cách ngắt furigana và phiên âm. Đọc lại câu tiếng Nhật và bản dịch, kiểm tra trợ từ, từ chỉ số lượng và độ khó của ví dụ. Đánh giá riêng mức từ vựng và mức chữ Hán. Nhãn N5 trên một từ không xác nhận mọi chữ Hán trong từ đó thuộc N5.

## Khi bổ sung nguồn bên ngoài

Xác minh điều khoản của từng bộ dữ liệu tại thời điểm nhập. Ghi tên nguồn, đường dẫn, phiên bản, mã mục hoặc mã câu, người đóng góp, giấy phép và phần sửa đổi. Giữ lại thông báo ghi công, yêu cầu chia sẻ tương tự và các hạn chế phân phối thực sự áp dụng. Xác minh riêng quyền dùng bản ghi âm nếu có. Không gán dữ liệu tự soạn cho tác giả hay từ điển bên ngoài.

## Hành trình và bài luyện

Các màn, tình huống và phương án lựa chọn trong `trail.json` được biên soạn cho trò chơi. Câu điền trợ từ lấy từ các ví dụ của `grammar.json`. Các bộ luyện tự do dùng lại mục từ và chữ Hán ở trên. Tất cả vẫn cần người dạy tiếng Nhật kiểm tra sự tự nhiên, trình độ, cách phát âm, bản dịch và khả năng có nhiều đáp án đúng trong cùng ngữ cảnh.

## Hội thoại

Bốn kịch bản, tên nhân vật, lời thoại, lựa chọn, phản hồi và tình huống trong `dialogues.json` được biên soạn cho trò chơi bằng trợ lý AI. Đây là các tình huống hư cấu, dùng lại mã từ, Kanji và ngữ pháp của dự án. Cần người dạy duyệt từng nhánh về mức độ N5, cách nói lịch sự, bộ đếm, cách đọc, độ tự nhiên và bản dịch. Số tiền ở quầy là ví dụ trong trò chơi. Tên và ngoại hình nhân vật do dự án tạo ra.

## Đời sống trong làng

Mười hội thoại mở rộng của `villageDialogues.json`, tên cửa hàng, nhiệm vụ và mẫu đặt hàng trong `village.json` được trợ lý AI biên soạn cho bối cảnh giả tưởng. Các mục từ và ngữ pháp liên kết dùng nguồn đã ghi ở trên. Số tiền và giờ hoạt động chỉ có ý nghĩa trong trò chơi. Kiểm tra nhãn tiếng Nhật, lời thoại, chú âm, bộ đếm, cách nói lịch sự, nghĩa tiếng Việt, câu trả lời và phân loại N5 trước khi đưa vào giảng dạy. Từ vựng phụ về cửa hàng và dịch vụ có thể vượt N5. Toàn bộ các mục này vẫn mang cờ `reviewed: false`.

### Lò bánh · Lượt 2

Lời của Emi, câu trả lời, bản dịch và giải thích trong `village.json` tại `lots[id=bakery].counter` do trợ lý AI biên soạn cho trò chơi. Các câu dùng mã từ và mẫu ngữ pháp đã có. Giá và tình trạng hết hàng là giả định trong trò chơi. Tất cả nội dung mới mang `reviewed: false`. Cần người dạy rà cách hỏi giá, lời đề nghị đổi món, câu từ chối, phản hồi sai, bản dịch và mức độ N5.

### Ngõ bắc và nhà bà Sumi · Lượt 3

Trợ lý AI biên soạn hai hội thoại `sumi-search`, `sumi-return` trong `villageDialogues.json`, cùng danh xưng, nhãn nhà và nhiệm vụ `lost-book` trong `village.json`. Đây là tình huống hư cấu dùng lại các mã từ và ngữ pháp hiện có. Toàn bộ nội dung mới để `reviewed: false`. Cần người dạy rà sáu lượt thoại, mười hai câu đáp, cách đọc, mức lịch sự khi nói với hàng xóm lớn tuổi, cụm từ chỉ vị trí, nghĩa Việt, phản hồi sai và độ phù hợp N5.
