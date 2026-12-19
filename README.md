# 雨上がり · After Rain

## Chặng A · Kiểm thử ngày 19/12/2026

Mở [AfterRain.html](AfterRain.html) trực tiếp trên Edge để chơi. Không cần máy chủ hoặc tham số đo. Muốn thử từ đầu mà vẫn giữ save đang chơi, dùng phiên InPrivate riêng. Không mở bản chơi trong hồ sơ thật để thử giao dịch.

- Đã đi bộ cả hai chiều qua cổng bắc, nhặt và trả sách, chơi lại hội thoại, mua bánh, tải lại khi kệ hết và giao cho Aki. Ví thử đi qua các mốc **1.200 → 1.260 → 1.140 → 1.340 ¥**. Sau tải lại, túi trống, 1/11 người quen và việc 2/10.
- Mở sách bằng **O** hoặc tra trực tiếp bằng **/**. Thử `ame`, `あめ`, `雨` hoặc `dien thoai`. Kết quả đồng âm có thẻ riêng cho mưa và kẹo.
- Bốn cặp ảnh và từng mẫu đo (lưu riêng, không đi kèm bản GitHub) gồm ngõ cũ, cổng bắc, ghế sách và cửa nhà Sumi. Ảnh chụp sau khi đo, cùng góc và canvas. [RESUME.md](RESUME.md) ghi chi tiết phép thử và giới hạn.

| Góc cố định | Median / p95 trước (ms) | Median / p95 sau (ms) | Tần số rAF gộp trước → sau (khung/s) |
| --- | ---: | ---: | ---: |
| Ngõ cũ | 7,00 / 14,00 | 7,00 / 14,00 | 117,54 → 116,20 |
| Cổng bắc | 7,00 / 7,10 | 7,00 / 7,10 | 143,72 → 143,79 |
| Ghế sách | 7,00 / 7,10 | 7,00 / 7,10 | 143,79 → 143,78 |

Cùng Edge 159 InPrivate, RTX 2050 qua D3D11, High, DPR 1, viewport, canvas và vùng vẽ WebGL 1912 × 948. Ba mẫu 5 giây cho mỗi góc ở mỗi bản. Trung vị và p95 không đổi ở độ chính xác ghi được. Tần số rAF ở ngõ cũ giảm khoảng 1,1%. Các mẫu ngắn, đứng yên, không đủ để kết luận tăng FPS hay suy ra độ mượt khi di chuyển.

## Hình ảnh sau mưa · Lượt 4

Mở `AfterRain.html` trực tiếp trên Edge. Phím **2** cho góc thấp nhìn dọc mặt đường ở ngõ cũ. Ánh đèn nhòe trên phần nhựa đường ẩm, còn bóng cây, cửa và bầu trời hiện rõ trong vũng nước. Mái ngói có rãnh ẩm và mép khô, vân gỗ chạy dọc từng tấm ở ghế. Vữa tường tán sáng hơn. Hai đèn cổng và biển すみの家 vẫn là mốc rẽ.

Để xem ngõ bắc, mở **V → Ra đường làng**, đi **W** qua trường và phòng khám tới ghế dưới mái. Nhấn **R** nhặt sách đỏ, đi **D** theo mũi tên về bên phải, **R** vào nhà, **T** trả sách. Khi ra nhà bằng **R**, nhân vật nhìn về nam. Đi **D** tới ghế rồi **W** về làng. Sách biến mất khỏi ghế nếu đã nhặt hoặc trả. Hãy dùng một cửa sổ InPrivate mới để xem từ đầu mà vẫn giữ tiến trình đang chơi.

### Đo lại trên cùng một máy

Khi cần dựng lại bản chơi với Node 24, chạy `node tools/pack.mjs` rồi `node tools/check.mjs` từ thư mục dự án. Để đo hai bản có sẵn thì bỏ qua bước dựng lại. Các bước đo chỉ tạo hoặc thay thế `AfterRain-profile.html`.

1. Chạy `node tools/measureFrames.mjs --v3` để dùng mốc trước chỉnh nếu có. Mở `AfterRain-profile.html?quality=high#v4base` trong một tab Edge InPrivate riêng. Để yên đến khi hiện đủ kết quả. Nếu thiếu tệp mốc thì chỉ đo bản hiện tại.
2. Giữ nguyên tab, chạy `node tools/measureFrames.mjs` để tạo lại bản đo từ `AfterRain.html`. Đổi đuôi thành `?quality=high#v4end` rồi **tải lại bằng Ctrl+R**. Chỉ đổi phần sau dấu # không nạp lại tệp. Chọn hai góc tương ứng qua các nút ảnh sau khi đo xong.
3. Giữ tab ở trước, không bấm phím, chụp màn hình, đổi cửa sổ, độ phân giải, mức thu phóng hay GPU trong khoảng đo. Kiểm tra cùng kích thước canvas thực, góc nhìn và môi trường trước khi so. Công cụ loại mẫu nếu kích thước canvas hoặc vùng vẽ WebGL thay đổi.

Có thể kiểm tra ngoại tuyến khi không dùng được Node. Mở [tools/checkOffline.html](tools/checkOffline.html) trong Edge InPrivate, chọn lần lượt các thư mục `src`, `data`, `vendor`, `tools` rồi chọn cùng lúc `AfterRain.html`, `index.html`, `styles.css`. Tùy chọn thêm `captures/AfterRain-v3.html` ở dòng cuối trước khi bấm **Đóng gói trong bộ nhớ và kiểm tra**. Chỉ chọn mã tin cậy từ dự án. Trang chạy mã kiểm tra trong Web Worker, không có thao tác ghi đĩa hay truyền tệp qua mạng. Tải lại trang để bắt đầu một lượt mới. Lớp tương thích hỗ trợ các API mà bộ kiểm tra này dùng. Vẫn ưu tiên Node 24 khi kiểm tra môi trường dòng lệnh.

Mỗi góc đo làm nóng 5 giây. Ba mẫu liên tiếp dài 5 giây, trước mỗi mẫu nghỉ 0,9 giây. Bảng hiển thị số khung, thời lượng, trung vị và p95 theo mili giây từ mốc `requestAnimationFrame`. Góc cửa chỉ chụp ảnh. Mẫu mất tiêu điểm, đổi độ phân giải, mất ngữ cảnh WebGL hoặc đổi GPU không dùng để so. Xem các số đo và giới hạn ở đầu `RESUME.md`.

![Đèn đường và mây chiều phản chiếu trên con ngõ sau mưa](captures/02.jpg)

Đi bộ trong một ngõ nhỏ ở Nhật sau mưa và học tiếng Nhật qua những vật nhìn thấy trên đường. Nhấn **B** để đến chiếc ghế gần đầu ngõ. Chọn một trong năm chấm sáng, xoay món đồ rồi nghe cách đọc từ và câu ví dụ.

## Tra từ trong sách O

Nhấn **O** rồi chọn **Tra từ**, hoặc nhấn **/** khi đang đi bộ để đặt con trỏ ngay vào ô tra. Tab này tìm trong toàn bộ 1.155 từ, 469 kanji và 43 mẫu ngữ pháp của sách, kể cả các mục chưa khám phá, các từ mở rộng và từ không gắn với vật thể. Các tab **Từ vựng**, **Kanji**, **Ngữ pháp** vẫn có ô tìm trong từng mục và dùng được với **Sổ tay**.

- Gõ kanji, hiragana, katakana, rōmaji hoặc nghĩa Việt có hay không dấu. Chẳng hạn, `gakkō` và `gakkou` cùng tìm được 学校. `dien thoai` tìm được 電話.
- Kết quả khớp trọn mục đứng trước kết quả khớp đầu từ rồi đến chuỗi con. `mua` ưu tiên 買う, còn `mưa` ưu tiên 雨. Nếu chưa tìm được mục nào, sách thử tìm trong ví dụ với từ khóa dài ít nhất ba ký tự.
- Thử `あめ` hoặc `ame`. 飴 (kẹo) và 雨 (mưa) có thẻ và trạng thái lưu riêng. Xem **Cùng cách đọc**, bấm chữ Hán có gạch chấm hoặc mẫu ngữ pháp liên quan khi có, rồi chọn **Trở lại** để về đúng kết quả.
- Gõ từ khóa chỉ xem trước. Chọn kết quả, nhấn **Enter** hoặc bấm **Lưu vào sổ** để ghi nhận. Trong ô tra, **↓** chuyển tới kết quả hiện tại, **Esc** xóa truy vấn, **Esc** lần nữa đóng sách. Dùng **N** để bật phiên âm Latinh.
- Nhãn **Chưa hiệu đính** lấy từ trạng thái từng mục. Bản này giữ nguyên nguồn JSON, mã từ và các khóa lưu trên trình duyệt.

## Khám phá làng · Giai đoạn 5

Nhấn **V → Ra đường làng** để đi bộ. Mười ô trắng trong V vẫn đưa bạn tới cửa các địa điểm cũ, gồm nhà Aki, lò bánh, tiệm tạp hóa, quán cà phê, hiệu sách, trường học, phòng khám, tiệm hoa, nhà trọ và tiệm sửa xe. Nhà bà Sumi nằm trong ngõ bắc và chỉ đến được bằng đường bộ. Mỗi nơi mở cửa đều có người trò chuyện và vật dụng để tra từ. Bốn nhà dân khác và hai vườn là cảnh quan bên ngoài. Làng và ngõ gốc là hai khu riêng, chuyển bằng bản đồ.

| Phím | Trong làng |
| --- | --- |
| V | Xem bản đồ, vị trí, số dư, túi đồ và việc đang làm. Chọn **Về ngõ sau mưa** để trở lại vị trí cũ |
| W A S D, kéo chuột | Đi bộ trên các đường giao nhau, nhìn quanh và đi qua cửa đang mở |
| R | Vào nhà khi đứng trước cửa. Nhặt sách bên ghế ở ngõ bắc. Ra ngoài khi ở nhà bà Sumi. Các nhà cũ vẫn mở bảng giao dịch và công việc |
| T | Trò chuyện với người trong phòng. Có thể chạm vào nhân vật hoặc nút tên |
| O, N | Mở sách N5 hoặc cài cách đọc, cỡ chữ và nhãn |
| Q, B | Quay lại hành trình học trong ngõ hoặc tới ghế đồ vật |

### Ngõ bắc · Trả sách cho bà Sumi · Lượt 3

1. Mở **AfterRain.html** trên Edge hoặc Chrome. Nhấn **V → Ra đường làng**. Bạn đứng giữa vườn cây và nhà Aki, nhìn về phía bắc. Đi thẳng **W** trên đường giữa, qua trường học và phòng khám, rồi qua cổng có hai đèn đỏ. Đường vàng trên V dẫn từ điểm xuất phát đến cửa nhà bà Sumi. Mũi tên cam chỉ vị trí và hướng nhìn, vạch vàng chỉ cửa.
2. Đến ghế dưới mái ngói ở cuối ngõ. Nhấn **R** để nhặt sách đỏ, đi sang phải **D** theo biển hình nhà. Nhà bà Sumi màu xanh trên bản đồ chỉ là mốc để đi bộ. Bạn có thể vào nhà hỏi bà về màu sách và nơi để quên trước khi nhặt. Bấm **Esc** hoặc **Tiếp tục đi bộ** để đóng V mà vẫn đứng tại chỗ.
3. Nhấn **R** trước cửa để vào, hoặc đi bộ qua cửa mở. Dùng **T** để nói chuyện với Sumi. Chọn **Xem bản dịch** khi cần và **Ẩn bản dịch** để tự đọc. Câu sai có giải thích, cho phép thử lại. Chọn **Kết thúc cuộc trò chuyện** sau khi xác nhận chủ sách, vị trí và chỗ đặt sách. Bà nhận sách, bạn được **60 ¥** làm quen một lần. Thử tra các vật trong phòng như bàn, sách, hoa, đồng hồ và trà.
4. Nhấn **R** trong nhà để ra ngoài. Khi đó bạn nhìn về hướng nam. Đi sang phải **D** theo biển hình cổng tới ghế, rồi **W** qua cổng về đường làng. Nếu tự đi lùi khỏi nhà mà vẫn nhìn về bắc thì dùng **A** rồi **S**.

Mặc định giữ WASD để đi và thả để dừng. Có thể bật **Chạm WASD để đi liên tục** trong V cho phiên chơi hiện tại. Chạm cùng phím lần nữa để dừng, phím khác để chuyển hướng. Mở bảng, mất tiêu điểm hoặc gặp vật chắn sẽ dừng bước.

Tuyến đi dài khoảng **42,3 m** tới ngưỡng cửa, gồm 12,4 m từ mép khu cũ. Làng có 11 nội thất. Nhiệm vụ tìm sách độc lập với 10 đơn giao hàng. Sách nhặt được lưu riêng trong `after-rain.village.v1`, không lấy sách đã mua trong túi. Sau khi tải lại, V cho biết việc đang làm. Bạn xuất phát lại từ ngõ gốc. Hai bài thoại mới và nhãn nhà đang chờ hiệu đính.

Dùng **Node.js 24** để chạy `node tools/pack.mjs` rồi `node tools/check.mjs` từ thư mục dự án. Bộ kiểm tra chung nạp Three.js và chạy cả `tools/testBranch.mjs`, gồm đi hai chiều, kiểm vật cản thật trong cảnh, tọa độ cửa, save cũ, trả sách và giao bánh.

### Lò bánh của Emi · Lượt 2

- Chọn **V → Lò bánh**, nhấn **R** để vào, rồi **R** để xem quầy. Chọn パン (bánh mì). Dùng **パンはいくらですか。** để hỏi giá hoặc gọi ngay bằng **パンをください。** Bật **Gợi dịch** nếu cần. Câu sai có giải thích tiếng Việt và có thể thử lại.
- Xem tên món, số lượng, giá và số dư dự kiến. Chỉ nút **Xác nhận mua 1 × パン · 120 ¥** mới trừ tiền. Hủy mua, trả lời sai, thiếu tiền, hết hàng hoặc giá vừa thay đổi đều giữ nguyên ví và túi.
- Mỗi mẻ có một bánh mì. Khi kệ báo hết, bánh đã mua vẫn ở trong túi sau khi tải lại. Emi có thể gợi ý お菓子 (bánh kẹo, 80 ¥). **Aki chỉ nhận パン**. Chọn **Chờ mẻ bánh mới · Miễn phí** để mở lại bán bánh mì. Nếu nước ép đã hết, bạn có thể hỏi giá sữa bò, đồng ý đổi món hoặc từ chối.
- Tới nhà Aki, vào nhà và giao một bánh mì để nhận **200 ¥** một lần. Với ví ban đầu 1.200 ¥ và chỉ một lần mua bánh, số dư lần lượt là 1.080 ¥ rồi 1.280 ¥. Mở lại sẽ thấy việc 2/10. Nhấn **O → Tra từ** hoặc **/** để tra lại món đã mua.

Lần đầu làm quen với mỗi cư dân mới trong làng được 60 yên. Đến trường ghép 5 thẻ để kiếm thêm 180 yên. Lời thoại là bài tập nhập vai. Các quầy khác vẫn dùng cách mua cũ.

Chạy `node tools/testBakery.mjs` để kiểm tra riêng giao dịch, bánh đã mua khi kệ hết, đổi món, mẻ mới và chống nhận thưởng trùng. Bộ kiểm tra chung cũng chạy các ca này.

Có 10 việc giao đồ, một việc tìm sách, 7 quầy và 23 mặt hàng tính theo từng quầy. Làng có 12 kịch bản với 96 nút và 222 câu đáp. Có thể nghe lại đoạn vừa học, thử câu đáp khác hoặc mở quầy sau hội thoại. Tổng cộng hai khu có 14 cư dân, 16 kịch bản. Tất cả học liệu đang chờ người duyệt.

Tiền, vật phẩm, người quen và việc đã hoàn thành lưu theo máy và trình duyệt. Sử dụng tệp tải về ở cùng vị trí hoặc cùng địa chỉ máy chủ để tiếp tục. Dùng nút màn hình trên thiết bị cảm ứng. Nên bật tăng tốc đồ họa. Lần đầu vào làng cần vài giây để dựng đường, nhà cửa và vật dụng.

## Trò chuyện với cư dân · Giai đoạn 4

Mở **AfterRain.html** trên Edge hoặc Chrome. Có thể gặp nhân vật ngay bằng phím **T** hay chọn **Hành trình → Trò chuyện với cư dân**. Khi đi bộ, đến gần và hướng về một nhân vật rồi nhấn **T**, chạm vào họ hoặc chọn nút trò chuyện. Nhấn **E** khi trỏ vào người để tra từ. Lúc hội thoại, nhấn **Nghe lại**, bật bản dịch khi cần, rồi chọn câu đáp hoặc chỉ vào vật trên ghế. Mở **Xem từ, Kanji và ngữ pháp** sau khi trả lời để nghe từng từ và xem cách dùng. Chú âm và cỡ chữ theo cài đặt **N**. Khi kết thúc, mở **Nghe lại cuộc trò chuyện** để phát lại từng câu mình vừa nghe hoặc đã chọn. Bản tổng kết chỉ hiển thị ở lượt hiện tại. Trong chế độ luyện tự do, chọn **Thử cách trả lời khác** để đi theo một nhánh khác.

| Màn | Tình huống | Kỹ năng |
| --- | --- | --- |
| 1–3 | Tìm đồ, nhận diện vật và gặp Yui ở hiên | Chào hỏi, nói về việc học, tìm đồ theo lời nhờ |
| 4–5 | Nghe và tìm, trò chuyện với Ren về mèo | Phân biệt đồ vật và động vật, diễn đạt sở thích, xin phép |
| 6–9 | Đọc chữ, điền trợ từ, tìm máy bán hàng và ghé quầy Sora | Chọn trà hoặc nước, hỏi giá và trả đúng số tiền |
| 10–11 | Tìm đường về và hẹn Yui hôm sau | Nghe giờ hẹn, xác nhận địa điểm và chọn vật mang theo |

Có 11 màn và tối đa 675 XP. Cuộc hội thoại được tính là một bước khi bạn bấm **Kết thúc cuộc trò chuyện**. Thoát giữa hội thoại sẽ bắt đầu lại từ lời chào. Tập nói ngoài thứ tự vẫn ghi vào sổ tay nhưng chỉ mở màn khi đúng bước đang học. Các nhân vật dùng kịch bản ngoại tuyến trong [dialogues.json](data/dialogues.json), không gửi giọng nói hay câu trả lời tới máy chủ. Phần phát âm phụ thuộc Web Speech API và giọng đọc của trình duyệt. Có thể dùng Tab, Enter và Esc thay cho chuột.

## Hành trình · Giai đoạn 3

Nhấn **Q** hoặc chọn **Hành trình**. Tra 5 vật khác nhau để mở màn 2. Có thể dùng **B** rồi lần lượt chạm từng món trên ghế. Nếu đã tắt tra từ trong **N**, bật lại để làm màn đầu. Những màn sau có bài nhìn vật, nghe rồi chọn trong cảnh, đọc nghĩa Kanji, điền trợ từ và tập mua nước. Chọn số ngay trên vật hoặc chạm trực tiếp vào vật. Với bàn phím, dùng Tab và Enter. **Esc** đưa bạn về góc nhìn ban đầu. Câu đã qua được lưu ngay. Chơi lại màn không cộng thêm XP.

**Luyện tự do** lấy 5 câu từ một trong sáu bộ bài. **Ôn hôm nay** cho học lại tối đa 10 thẻ đến hạn mỗi lượt. Một lần sai đưa thẻ về mốc 5 phút, kể cả khi sửa đúng ngay sau đó. Các mốc trả lời đúng khi đến hạn là 1, 3, 7, 15 và 30 ngày. Việc lưu phụ thuộc vào localStorage của cùng địa chỉ và trình duyệt. Nếu thiết bị không có giọng đọc Nhật, dùng nút **Gợi ý** trong bài nghe.

## Học tiếng Nhật · Giai đoạn 2

Nhấn **B**, chọn cuốn sách xanh rồi bấm **Mở sách N5**. Phím **O** mở sách trực tiếp. Bạn có thể tìm theo chữ Nhật, cách đọc, rōmaji hoặc nghĩa tiếng Việt có dấu hay không dấu. Chọn bộ lọc **Trong ngõ** để học từ trên vật thể. Bấm vào từng chữ Hán có gạch chấm để xem số nét, âm Hán Việt, âm On, âm Kun và các từ có chữ đó. Dùng **Sổ tay** để xem lại các mục đã mở hoặc lưu trên trình duyệt.

[Hiên đọc sách](captures/n5-desk.jpg) · [Chỗ trú của mèo](captures/n5-cat.jpg) · [Xe cuối ngõ](captures/n5-car.jpg)

Trỏ vào mèo, xe đạp, hộp thư, cửa sổ, mặt đường hay vũng nước để xem nhãn nhanh. Nhấp để mở thẻ có cách viết, hiragana, nghĩa Việt và Anh cùng ví dụ dịch sang tiếng Việt. Trên thẻ có thể ẩn chú âm hoặc hiện phiên âm Latinh.

| Thao tác | Tác dụng |
| --- | --- |
| B hoặc **Đồ vật trên ghế** | Đến ghế và đánh dấu các món có thể cầm. Dùng Tab rồi Enter để chọn một món |
| I J K L | Ngẩng, nhìn trái, cúi, nhìn phải bằng bàn phím |
| Enter hoặc nhấp chuột | Tra từ ở tâm ngắm hoặc dưới con trỏ |
| E hoặc **Cầm lên** | Cầm chai trà, sách, táo, máy ảnh hoặc ô. Vật cố định chỉ mở thẻ |
| Kéo vật hoặc dùng phím mũi tên | Xoay vật đang cầm |
| Esc | Đặt lại vật và đóng thẻ hoặc thoát cài đặt |
| N hoặc nút **N5** | Chọn ngôn ngữ nhãn, furigana, rōmaji, cỡ chữ hoặc tắt tra từ |

Trên màn hình cảm ứng, chạm để mở thẻ, giữ khoảng nửa giây để cầm, vuốt để xoay và bấm **Đặt lại**. Tùy chọn học được lưu trên trình duyệt nếu thiết bị cho phép. Giọng đọc `ja-JP` phụ thuộc Web Speech API và giọng tiếng Nhật sẵn có. Một số giọng có thể cần mạng.

**Học liệu mẫu đang chờ hiệu đính.** Trong [1.155 mục từ](data/vocab.json), 674 mục lấy theo OpenJLPT và 174 mục bổ sung được xếp tạm vào lộ trình N5. Trong [469 chữ Hán](data/kanji.json), 107 chữ thuộc nhóm cơ bản của dự án. Có [43 mẫu ngữ pháp](data/grammar.json) với 139 ví dụ. Toàn bộ học liệu đều mang cờ `reviewed: false`. Cấp độ do nhóm biên soạn ước lượng. Xem [quy ước](data/README.md) và [nguồn cùng giấy phép](data/SOURCES.md).

Học liệu phái sinh từ OpenJLPT theo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), với dữ liệu nguồn từ Jonathan Waller, JMdict và KANJIDIC2 của EDRDG, Tatoeba. Bản này bổ sung tiếng Việt và ví dụ mới.

## Mở cảnh

Mở **AfterRain.html** bằng Edge hoặc Chrome. Tệp này chứa toàn bộ mã, Three.js và vật liệu tạo bằng thuật toán. Bạn có thể chép riêng tệp sang máy khác và mở ngoại tuyến. Trình duyệt cần hỗ trợ WebGL 2, `EXT_color_buffer_float` và import map. Nếu gặp lỗi bộ đệm HDR, hãy kiểm tra tùy chọn tăng tốc đồ họa của trình duyệt.

Nhấn **Tự đi** để đi từ đầu ngõ đến trước xe trong khoảng 41 giây. Nhấn lần nữa khi đã tới nơi để quay về. Bạn có thể điều khiển bằng tay bất cứ lúc nào. Âm thanh bắt đầu sau lần tương tác đầu tiên.

| Thao tác | Tác dụng |
| --- | --- |
| W A S D hoặc các phím mũi tên | Đi theo hướng nhìn, tiến lùi hoặc bước ngang |
| Giữ Shift | Đi nhanh |
| Giữ và kéo chuột | Nhìn quanh |
| Nhấp vào cảnh / Esc khi đã tắt tra từ | Khóa / thả con trỏ chuột |
| Phím cách | Bắt đầu hoặc dừng tự đi |
| 1 / 2 / 3 / 4 / 5 | Đầu ngõ / vũng nước / mây và dây điện / đèn pha / quay đầu |
| M / F / H | Bật tắt âm thanh / toàn màn hình / giao diện |
| P | Lưu ảnh PNG của khung hình, ẩn các nút điều khiển |
| G | Xem tốc độ khung hình, độ phân giải và mức phơi sáng |

Trên màn hình cảm ứng, giữ và kéo ở bên trái để di chuyển, vuốt bên phải để xoay camera. Tùy chọn giảm chuyển động của hệ điều hành sẽ tắt nhịp lắc camera và hiệu ứng lướt giữa các góc.

## Chạy và chỉnh sửa mã nguồn

Dùng một máy chủ tĩnh ở thư mục có `index.html`. Ví dụ trên máy có Python 3, chạy lệnh sau rồi mở [cảnh trên máy này](http://127.0.0.1:8765/).

```sh
python -m http.server 8765 --bind 127.0.0.1
```

Mặc định, chương trình tự điều chỉnh số điểm ảnh khi tốc độ khung hình thay đổi. Dùng [chế độ nhẹ](http://127.0.0.1:8765/?quality=low) để giới hạn ở 0,85 triệu điểm ảnh và tắt MSAA. [Chế độ cao](http://127.0.0.1:8765/?quality=high) cho phép tối đa 4 triệu điểm ảnh với MSAA 4×.

Sau khi chỉnh sửa, dùng Node.js 24 để đóng gói lại và kiểm tra. Hai lệnh chỉ dùng các tệp có sẵn trong dự án.

```sh
node tools/pack.mjs
node tools/check.mjs
```

Bài kiểm tra đối chiếu dữ liệu nhúng với JSON gốc, kiểm tra mã từ, cách ghép chú âm, chọn vật bằng tia, xoay và trả vật về đúng vị trí, hướng và kích thước. Khi kiểm tra trên trình duyệt, thử mở thẻ một vật cố định, sau đó nhấn B, cầm từng món trên ghế và nhấn Esc. Nhấn G để xem tốc độ khung hình trên máy đang dùng.

Có thể chạy riêng `node tools/testSearch.mjs` để thử xếp hạng, từ đồng âm và liên kết bài học. `tools/check.mjs` cũng chạy bài thử này và đối chiếu cả tám tệp JSON với học liệu nhúng trong `AfterRain.html`.

### Bố cục dự án

- `src/main.js` khởi tạo cảnh, ghép các nguồn sáng và điều chỉnh độ phân giải theo hiệu năng.
- `src/core/skyAndGI.js` tính ánh sáng xuyên qua trường mật độ mây 3D lúc tải cảnh, dựng bản đồ môi trường HDR và trường chiếu sáng gián tiếp từ đèn đường, cửa sổ, cửa ra vào và đèn pha.
- `src/core/contactLight.js` bổ sung ánh sáng hắt cự ly gần và bóng tiếp xúc từ màu và chiều sâu của khung hình.
- `src/core/postProcess.js` dựng phản chiếu phẳng theo camera, tự đo sáng, bloom, chuyển dải sáng AgX, méo ống kính và hạt phim.
- `src/core/textures.js` tạo bản đồ màu, pháp tuyến, độ nhám và độ ẩm. `src/core/audio.js` tổng hợp âm thanh bằng Web Audio.
- `src/world/` và `src/props/` dựng ngõ, rãnh thoát nước, nhà dân, cây, đường dây, xe và các vật dụng. Một đơn vị trong cảnh tương ứng một mét.
- `src/player/` điều khiển camera, va chạm, bước chân, cảm ứng và giao diện. Tầm mắt khi đi là 1,58 m.
- `src/interaction/` chọn bề mặt dưới con trỏ, hiệu chỉnh theo độ méo ống kính, hiển thị nhãn và xử lý cầm, xoay, đặt lại.
- `src/study/` đọc dữ liệu, dựng thẻ, xử lý giọng đọc và lưu cài đặt. `data/scene.json` ánh xạ tên vật thể sang mã từ trong `data/vocab.json`.
- `src/props/lessonProps.js` dựng các món đồ có thể cầm, ghế, mèo, máy bán nước, biển chỉ dẫn và đèn lồng.
- `vendor/three/` chứa Three.js r175 và giấy phép MIT. `tools/` chứa trình đóng gói và bài kiểm tra.

### Đối chiếu hình ảnh

Thư mục [captures](captures/) chứa 15 góc Full HD và một góc dọc chụp từ cảnh gốc trước khi thêm học liệu. Tọa độ của từng góc Full HD nằm trong [views.json](captures/views.json). Khi cảnh tải xong, có thể thử góc gần xe đạp trong bảng điều khiển của trình duyệt.

```js
const alley = window.__alleyDebug;
alley.setIdleSway(false);
alley.setView(-4.82, 0.13, 1.565, 0.037, 0.10);
alley.stats();
```

Các đối số lần lượt là vị trí dọc ngõ, độ lệch ngang, độ cao mắt tính bằng mét, góc xoay và góc ngẩng tính bằng radian. Chờ phơi sáng ổn định rồi nhấn P. Nhịp gió, gợn nước và hạt phim thay đổi theo thời gian nên mỗi khung hình có thể khác nhau đôi chút.

Ánh sáng gián tiếp là phép xấp xỉ để duy trì tốc độ đi bộ thời gian thực. Nguồn sáng ngoài khung hình vẫn đóng góp qua trường ánh sáng 3D, nhưng chi tiết hắt sáng gần phụ thuộc những gì camera nhìn thấy. Mây được tính trước từ một thể tích 3D, sau đó dịch chuyển nhẹ trên nền trời. Các cụm lá dùng bề mặt có độ trong suốt nên có thể lộ cạnh ở cự ly rất gần.

### Ảnh tham khảo

Các liên kết sau dùng để đối chiếu thị giác. Cảnh tự dựng hình và vật liệu, hoạt động độc lập với các trang này.

- [Unsplash · Ngõ giữa hai dãy nhà](https://unsplash.com/photos/empty-pathway-between-houses-GhGfjaZyYIs) — tỷ lệ mặt đường, mái nhà và đường dây.
- [GANREF · Ngõ sau mưa](https://ganref.jp/m/masahira/portfolios/photo_detail/3495506) — màu đèn phản chiếu trên mặt đường ẩm.
- [Weathernews · Mây chiều](https://weathernews.jp/s/curation/detail.html?cuid=202508140126) — chuyển sắc giữa đỉnh mây đón nắng và phần chân mây trong bóng râm.
