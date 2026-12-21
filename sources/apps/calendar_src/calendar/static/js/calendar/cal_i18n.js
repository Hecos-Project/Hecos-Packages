/**
 * cal_i18n.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hecos Calendar — Offline Multi-Language Locale Pack (Europe, Americas, Asia)
 * FullCalendar v6.1.11 standard bundle only embeds 'en'; this module supplies
 * firstDay, direction (RTL/LTR), FullCalendar texts, and live UI labels for
 * every supported locale without external CDN fetches.
 * ─────────────────────────────────────────────────────────────────────────────
 */
(function () {
    'use strict';

    const LOCALE_PACKS = {
        'en-US': {
            firstDay: 0, dir: 'ltr',
            today: 'Today', allDay: 'All day', noEvents: 'No events to display', more: (n) => `+${n} more`,
            month: 'Month', week: 'Week', list: 'List',
            localeLabel: 'Locale / Format', holidaysLabel: 'Public Holidays',
            colors: 'Colors', sync: 'iSync', importEvent: 'Import Event', addEvent: 'Add Event',
            colorsHeading: 'Background & Day Column Colors', dayCols: 'Day Columns',
            bgLabel: 'Calendar Background', resetAll: 'Reset All Calendar Styles',
            syncNow: 'Sync Now', addBtn: 'Add', holidayBadge: 'Public Holiday',
            close: 'Close', saving: 'Saving...', saved: 'Saved', error: 'Error',
            autosaveHint: '* Selections are saved automatically after a short delay.',
            syncHint: '* Use the private iCal URL from Google or Apple Calendar settings. Events are imported automatically.'
        },
        'en-GB': {
            firstDay: 1, dir: 'ltr',
            today: 'Today', allDay: 'All day', noEvents: 'No events to display', more: (n) => `+${n} more`,
            month: 'Month', week: 'Week', list: 'List',
            localeLabel: 'Locale / Format', holidaysLabel: 'Public Holidays',
            colors: 'Colours', sync: 'iSync', importEvent: 'Import Event', addEvent: 'Add Event',
            colorsHeading: 'Background & Day Column Colours', dayCols: 'Day Columns',
            bgLabel: 'Calendar Background', resetAll: 'Reset All Calendar Styles',
            syncNow: 'Sync Now', addBtn: 'Add', holidayBadge: 'Public Holiday',
            close: 'Close', saving: 'Saving...', saved: 'Saved', error: 'Error',
            autosaveHint: '* Selections are saved automatically after a short delay.',
            syncHint: '* Use the private iCal URL from Google or Apple Calendar settings. Events are imported automatically.'
        },
        'it': {
            firstDay: 1, dir: 'ltr',
            today: 'Oggi', allDay: 'Tutto il giorno', noEvents: 'Nessun evento da visualizzare', more: (n) => `+${n} altri`,
            month: 'Mese', week: 'Settimana', list: 'Lista',
            localeLabel: 'Lingua / Formato', holidaysLabel: 'Festività Pubbliche',
            colors: 'Colori', sync: 'iSync', importEvent: 'Importa Evento', addEvent: 'Aggiungi Evento',
            colorsHeading: 'Colori Sfondo e Colonne Giorni', dayCols: 'Colonne Giorni',
            bgLabel: 'Colore Sfondo Calendario', resetAll: 'Ripristina Tutti gli Stili',
            syncNow: 'Sincronizza Ora', addBtn: 'Aggiungi', holidayBadge: 'Festività Pubblica',
            close: 'Chiudi', saving: 'Salvataggio...', saved: 'Salvato', error: 'Errore',
            autosaveHint: '* Le selezioni vengono salvate automaticamente.',
            syncHint: '* Usa l\'indirizzo privato (iCal) dalle impostazioni di Google o Apple Calendar. Gli eventi verranno scaricati automaticamente.'
        },
        'es': {
            firstDay: 1, dir: 'ltr',
            today: 'Hoy', allDay: 'Todo el día', noEvents: 'No hay eventos para mostrar', more: (n) => `+${n} más`,
            month: 'Mes', week: 'Semana', list: 'Lista',
            localeLabel: 'Idioma / Formato', holidaysLabel: 'Días Festivos',
            colors: 'Colores', sync: 'iSync', importEvent: 'Importar Evento', addEvent: 'Añadir Evento',
            colorsHeading: 'Colores de Fondo y Columnas de Días', dayCols: 'Columnas de Días',
            bgLabel: 'Fondo del Calendario', resetAll: 'Restablecer Todos los Estilos',
            syncNow: 'Sincronizar', addBtn: 'Añadir', holidayBadge: 'Día Festivo',
            close: 'Cerrar', saving: 'Guardando...', saved: 'Guardado', error: 'Error',
            autosaveHint: '* Los cambios se guardan automáticamente.',
            syncHint: '* Usa la URL privada iCal de Google o Apple Calendar para importar eventos automáticamente.'
        },
        'fr': {
            firstDay: 1, dir: 'ltr',
            today: "Aujourd'hui", allDay: 'Toute la journée', noEvents: 'Aucun événement à afficher', more: (n) => `+${n} de plus`,
            month: 'Mois', week: 'Semaine', list: 'Liste',
            localeLabel: 'Langue / Format', holidaysLabel: 'Jours Fériés',
            colors: 'Couleurs', sync: 'iSync', importEvent: 'Importer', addEvent: 'Ajouter',
            colorsHeading: 'Couleurs de Fond et Colonnes', dayCols: 'Colonnes des Jours',
            bgLabel: 'Fond du Calendrier', resetAll: 'Réinitialiser les Styles',
            syncNow: 'Synchroniser', addBtn: 'Ajouter', holidayBadge: 'Jour Férié',
            close: 'Fermer', saving: 'Enregistrement...', saved: 'Enregistré', error: 'Erreur',
            autosaveHint: '* Les choix sont enregistrés automatiquement.',
            syncHint: '* Utilisez l\'URL privée iCal de Google ou Apple Calendar.'
        },
        'de': {
            firstDay: 1, dir: 'ltr',
            today: 'Heute', allDay: 'Ganztägig', noEvents: 'Keine Ereignisse anzuzeigen', more: (n) => `+${n} weitere`,
            month: 'Monat', week: 'Woche', list: 'Liste',
            localeLabel: 'Sprache / Format', holidaysLabel: 'Feiertage',
            colors: 'Farben', sync: 'iSync', importEvent: 'Importieren', addEvent: 'Termin hinzufügen',
            colorsHeading: 'Hintergrund- & Tagesspaltenfarben', dayCols: 'Tagesspalten',
            bgLabel: 'Kalenderhintergrund', resetAll: 'Alle Stile zurücksetzen',
            syncNow: 'Jetzt synchronisieren', addBtn: 'Hinzufügen', holidayBadge: 'Feiertag',
            close: 'Schließen', saving: 'Speichern...', saved: 'Gespeichert', error: 'Fehler',
            autosaveHint: '* Änderungen werden automatisch gespeichert.',
            syncHint: '* Private iCal-URL aus Google- oder Apple-Kalender verwenden.'
        },
        'pt': {
            firstDay: 1, dir: 'ltr',
            today: 'Hoje', allDay: 'Todo o dia', noEvents: 'Sem eventos para mostrar', more: (n) => `+${n} mais`,
            month: 'Mês', week: 'Semana', list: 'Lista',
            localeLabel: 'Idioma / Formato', holidaysLabel: 'Feriados Públicos',
            colors: 'Cores', sync: 'iSync', importEvent: 'Importar Evento', addEvent: 'Adicionar Evento',
            colorsHeading: 'Cores de Fundo e Colunas dos Dias', dayCols: 'Colunas dos Dias',
            bgLabel: 'Fundo do Calendário', resetAll: 'Repor Todos os Estilos',
            syncNow: 'Sincronizar', addBtn: 'Adicionar', holidayBadge: 'Feriado',
            close: 'Fechar', saving: 'A guardar...', saved: 'Guardado', error: 'Erro',
            autosaveHint: '* As alterações são guardadas automaticamente.',
            syncHint: '* Use o URL iCal privado do Google ou Apple Calendar.'
        },
        'pt-BR': {
            firstDay: 0, dir: 'ltr',
            today: 'Hoje', allDay: 'Dia inteiro', noEvents: 'Nenhum evento para exibir', more: (n) => `+${n} mais`,
            month: 'Mês', week: 'Semana', list: 'Lista',
            localeLabel: 'Idioma / Formato', holidaysLabel: 'Feriados',
            colors: 'Cores', sync: 'iSync', importEvent: 'Importar Evento', addEvent: 'Adicionar Evento',
            colorsHeading: 'Cores de Fundo e Colunas dos Dias', dayCols: 'Colunas dos Dias',
            bgLabel: 'Fundo do Calendário', resetAll: 'Redefinir Estilos',
            syncNow: 'Sincronizar', addBtn: 'Adicionar', holidayBadge: 'Feriado',
            close: 'Fechar', saving: 'Salvando...', saved: 'Salvo', error: 'Erro',
            autosaveHint: '* As alterações são salvas automaticamente.',
            syncHint: '* Use a URL iCal privada do Google ou Apple Calendar.'
        },
        'nl': {
            firstDay: 1, dir: 'ltr',
            today: 'Vandaag', allDay: 'Hele dag', noEvents: 'Geen evenementen', more: (n) => `+${n} meer`,
            month: 'Maand', week: 'Week', list: 'Lijst',
            localeLabel: 'Taal / Formaat', holidaysLabel: 'Feestdagen',
            colors: 'Kleuren', sync: 'iSync', importEvent: 'Importeren', addEvent: 'Toevoegen',
            colorsHeading: 'Achtergrond & Dagkolomkleuren', dayCols: 'Dagkolommen',
            bgLabel: 'Agenda-achtergrond', resetAll: 'Stijlen resetten',
            syncNow: 'Nu synchroniseren', addBtn: 'Toevoegen', holidayBadge: 'Feestdag',
            close: 'Sluiten', saving: 'Opslaan...', saved: 'Opgeslagen', error: 'Fout',
            autosaveHint: '* Keuzes worden automatisch opgeslagen.',
            syncHint: '* Gebruik de privé iCal-URL van Google of Apple Agenda.'
        },
        'pl': {
            firstDay: 1, dir: 'ltr',
            today: 'Dziś', allDay: 'Cały dzień', noEvents: 'Brak wydarzeń', more: (n) => `+${n} więcej`,
            month: 'Miesiąc', week: 'Tydzień', list: 'Lista',
            localeLabel: 'Język / Format', holidaysLabel: 'Święta',
            colors: 'Kolory', sync: 'iSync', importEvent: 'Importuj', addEvent: 'Dodaj',
            colorsHeading: 'Kolory tła i kolumn dni', dayCols: 'Kolumny dni',
            bgLabel: 'Tło kalendarza', resetAll: 'Resetuj style',
            syncNow: 'Synchronizuj', addBtn: 'Dodaj', holidayBadge: 'Święto',
            close: 'Zamknij', saving: 'Zapisywanie...', saved: 'Zapisano', error: 'Błąd',
            autosaveHint: '* Wybory są zapisywane automatycznie.',
            syncHint: '* Użyj prywatnego adresu iCal z Google lub Apple Calendar.'
        },
        'ru': {
            firstDay: 1, dir: 'ltr',
            today: 'Сегодня', allDay: 'Весь день', noEvents: 'Нет событий', more: (n) => `+ещё ${n}`,
            month: 'Месяц', week: 'Неделя', list: 'Список',
            localeLabel: 'Язык / Формат', holidaysLabel: 'Праздники',
            colors: 'Цвета', sync: 'iSync', importEvent: 'Импорт', addEvent: 'Добавить',
            colorsHeading: 'Цвета фона и столбцов дней', dayCols: 'Столбцы дней',
            bgLabel: 'Фон календаря', resetAll: 'Сбросить стили',
            syncNow: 'Синхронизировать', addBtn: 'Добавить', holidayBadge: 'Праздник',
            close: 'Закрыть', saving: 'Сохранение...', saved: 'Сохранено', error: 'Ошибка',
            autosaveHint: '* Настройки сохраняются автоматически.',
            syncHint: '* Используйте приватный iCal URL из Google или Apple Calendar.'
        },
        'tr': {
            firstDay: 1, dir: 'ltr',
            today: 'Bugün', allDay: 'Tüm gün', noEvents: 'Etkinlik yok', more: (n) => `+${n} daha`,
            month: 'Ay', week: 'Hafta', list: 'Liste',
            localeLabel: 'Dil / Biçim', holidaysLabel: 'Resmi Tatiller',
            colors: 'Renkler', sync: 'iSync', importEvent: 'İçe Aktar', addEvent: 'Ekle',
            colorsHeading: 'Arka Plan ve Gün Sütunu Renkleri', dayCols: 'Gün Sütunları',
            bgLabel: 'Takvim Arka Planı', resetAll: 'Tüm Stilleri Sıfırla',
            syncNow: 'Şimdi Eşitle', addBtn: 'Ekle', holidayBadge: 'Resmi Tatil',
            close: 'Kapat', saving: 'Kaydediliyor...', saved: 'Kaydedildi', error: 'Hata',
            autosaveHint: '* Seçimler otomatik olarak kaydedilir.',
            syncHint: '* Google veya Apple Takvim özel iCal URL adresini kullanın.'
        },
        'ja': {
            firstDay: 0, dir: 'ltr',
            today: '今日', allDay: '終日', noEvents: '予定はありません', more: (n) => `他 ${n} 件`,
            month: '月', week: '週', list: 'リスト',
            localeLabel: '言語 / 形式', holidaysLabel: '祝日',
            colors: 'カラー', sync: 'iSync', importEvent: 'インポート', addEvent: '予定を追加',
            colorsHeading: '背景と曜日列のカラー', dayCols: '曜日列',
            bgLabel: 'カレンダー背景', resetAll: 'スタイルをリセット',
            syncNow: '今すぐ同期', addBtn: '追加', holidayBadge: '祝日',
            close: '閉じる', saving: '保存中...', saved: '保存しました', error: 'エラー',
            autosaveHint: '* 設定は自動的に保存されます。',
            syncHint: '* Google / Apple カレンダーの非公開 iCal URL を入力してください。'
        },
        'zh-CN': {
            firstDay: 1, dir: 'ltr',
            today: '今天', allDay: '全天', noEvents: '暂无日程', more: (n) => `还有 ${n} 项`,
            month: '月', week: '周', list: '列表',
            localeLabel: '语言 / 格式', holidaysLabel: '公共假期',
            colors: '颜色', sync: 'iSync', importEvent: '导入日程', addEvent: '添加日程',
            colorsHeading: '背景与星期列颜色', dayCols: '星期列',
            bgLabel: '日历背景', resetAll: '重置所有样式',
            syncNow: '立即同步', addBtn: '添加', holidayBadge: '公共假期',
            close: '关闭', saving: '保存中...', saved: '已保存', error: '错误',
            autosaveHint: '* 设置将在短时间后自动保存。',
            syncHint: '* 使用 Google 或 Apple 日历的私有 iCal URL 自动同步日程。'
        },
        'zh-TW': {
            firstDay: 0, dir: 'ltr',
            today: '今天', allDay: '全天', noEvents: '沒有活動', more: (n) => `還有 ${n} 項`,
            month: '月', week: '週', list: '清單',
            localeLabel: '語言 / 格式', holidaysLabel: '國定假日',
            colors: '顏色', sync: 'iSync', importEvent: '匯入活動', addEvent: '新增活動',
            colorsHeading: '背景與星期欄顏色', dayCols: '星期欄',
            bgLabel: '行事曆背景', resetAll: '重設所有樣式',
            syncNow: '立即同步', addBtn: '新增', holidayBadge: '國定假日',
            close: '關閉', saving: '儲存中...', saved: '已儲存', error: '錯誤',
            autosaveHint: '* 設定會自動儲存。',
            syncHint: '* 請輸入 Google 或 Apple 行事曆的私人 iCal 網址。'
        },
        'ko': {
            firstDay: 0, dir: 'ltr',
            today: '오늘', allDay: '종일', noEvents: '일정이 없습니다', more: (n) => `+${n}개 더보기`,
            month: '월', week: '주', list: '목록',
            localeLabel: '언어 / 형식', holidaysLabel: '공휴일',
            colors: '색상', sync: 'iSync', importEvent: '일정 가져오기', addEvent: '일정 추가',
            colorsHeading: '배경 및 요일 열 색상', dayCols: '요일 열',
            bgLabel: '캘린더 배경', resetAll: '모든 스타일 초기화',
            syncNow: '지금 동기화', addBtn: '추가', holidayBadge: '공휴일',
            close: '닫기', saving: '저장 중...', saved: '저장됨', error: '오류',
            autosaveHint: '* 설정이 자동으로 저장됩니다.',
            syncHint: '* Google 또는 Apple 캘린더의 비공개 iCal URL을 입력하세요.'
        },
        'th': {
            firstDay: 1, dir: 'ltr',
            today: 'วันนี้', allDay: 'ทั้งวัน', noEvents: 'ไม่มีกิจกรรม', more: (n) => `+อีก ${n}`,
            month: 'เดือน', week: 'สัปดาห์', list: 'รายการ',
            localeLabel: 'ภาษา / รูปแบบ', holidaysLabel: 'วันหยุดนักขัตฤกษ์',
            colors: 'สี', sync: 'iSync', importEvent: 'นำเข้ากิจกรรม', addEvent: 'เพิ่มกิจกรรม',
            colorsHeading: 'สีพื้นหลังและคอลัมน์วัน', dayCols: 'คอลัมน์วัน',
            bgLabel: 'พื้นหลังปฏิทิน', resetAll: 'รีเซ็ตสไตล์ทั้งหมด',
            syncNow: 'ซิงค์ทันที', addBtn: 'เพิ่ม', holidayBadge: 'วันหยุดนักขัตฤกษ์',
            close: 'ปิด', saving: 'กำลังบันทึก...', saved: 'บันทึกแล้ว', error: 'ข้อผิดพลาด',
            autosaveHint: '* ระบบจะบันทึกการตั้งค่าโดยอัตโนมัติ',
            syncHint: '* ใช้ URL iCal ส่วนตัวจาก Google หรือ Apple Calendar'
        },
        'vi': {
            firstDay: 1, dir: 'ltr',
            today: 'Hôm nay', allDay: 'Cả ngày', noEvents: 'Không có sự kiện', more: (n) => `+${n} thêm`,
            month: 'Tháng', week: 'Tuần', list: 'Danh sách',
            localeLabel: 'Ngôn ngữ / Định dạng', holidaysLabel: 'Ngày lễ',
            colors: 'Màu sắc', sync: 'iSync', importEvent: 'Nhập sự kiện', addEvent: 'Thêm sự kiện',
            colorsHeading: 'Màu nền & Cột ngày', dayCols: 'Cột ngày',
            bgLabel: 'Nền lịch', resetAll: 'Đặt lại kiểu',
            syncNow: 'Đồng bộ ngay', addBtn: 'Thêm', holidayBadge: 'Ngày lễ',
            close: 'Đóng', saving: 'Đang lưu...', saved: 'Đã lưu', error: 'Lỗi',
            autosaveHint: '* Thay đổi được lưu tự động.',
            syncHint: '* Dùng liên kết iCal riêng tư từ Google hoặc Apple Calendar.'
        },
        'id': {
            firstDay: 1, dir: 'ltr',
            today: 'Hari ini', allDay: 'Sepanjang hari', noEvents: 'Tidak ada acara', more: (n) => `+${n} lagi`,
            month: 'Bulan', week: 'Minggu', list: 'Daftar',
            localeLabel: 'Bahasa / Format', holidaysLabel: 'Hari Libur',
            colors: 'Warna', sync: 'iSync', importEvent: 'Impor Acara', addEvent: 'Tambah Acara',
            colorsHeading: 'Warna Latar & Kolom Hari', dayCols: 'Kolom Hari',
            bgLabel: 'Latar Kalender', resetAll: 'Reset Semua Gaya',
            syncNow: 'Sinkron Sekarang', addBtn: 'Tambah', holidayBadge: 'Hari Libur Nasional',
            close: 'Tutup', saving: 'Menyimpan...', saved: 'Tersimpan', error: 'Kesalahan',
            autosaveHint: '* Pilihan disimpan otomatis.',
            syncHint: '* Gunakan URL iCal privat dari Google atau Apple Calendar.'
        },
        'ms': {
            firstDay: 1, dir: 'ltr',
            today: 'Hari ini', allDay: 'Sepanjang hari', noEvents: 'Tiada acara', more: (n) => `+${n} lagi`,
            month: 'Bulan', week: 'Minggu', list: 'Senarai',
            localeLabel: 'Bahasa / Format', holidaysLabel: 'Cuti Umum',
            colors: 'Warna', sync: 'iSync', importEvent: 'Import Acara', addEvent: 'Tambah Acara',
            colorsHeading: 'Warna Latar & Lajur Hari', dayCols: 'Lajur Hari',
            bgLabel: 'Latar Kalendar', resetAll: 'Set Semula Gaya',
            syncNow: 'Segerak Sekarang', addBtn: 'Tambah', holidayBadge: 'Cuti Umum',
            close: 'Tutup', saving: 'Menyimpan...', saved: 'Disimpan', error: 'Ralat',
            autosaveHint: '* Pilihan disimpan secara automatik.',
            syncHint: '* Gunakan URL iCal peribadi daripada Google atau Apple Calendar.'
        },
        'fil': {
            firstDay: 0, dir: 'ltr',
            today: 'Ngayon', allDay: 'Buong araw', noEvents: 'Walang nakatala', more: (n) => `+${n} pa`,
            month: 'Buwan', week: 'Linggo', list: 'Listahan',
            localeLabel: 'Wika / Pormat', holidaysLabel: 'Mga Pista Opisyal',
            colors: 'Mga Kulay', sync: 'iSync', importEvent: 'Mag-import', addEvent: 'Magdagdag',
            colorsHeading: 'Kulay ng Background at Hanay ng Araw', dayCols: 'Mga Hanay ng Araw',
            bgLabel: 'Background ng Kalendaryo', resetAll: 'I-reset ang Lahat ng Estilo',
            syncNow: 'I-sync Ngayon', addBtn: 'Idagdag', holidayBadge: 'Pista Opisyal',
            close: 'Isara', saving: 'Sine-save...', saved: 'Na-save', error: 'Error',
            autosaveHint: '* Awtomatikong sine-save ang mga pagbabago.',
            syncHint: '* Gamitin ang pribadong iCal URL mula sa Google o Apple Calendar.'
        },
        'hi': {
            firstDay: 0, dir: 'ltr',
            today: 'आज', allDay: 'पूरे दिन', noEvents: 'कोई कार्यक्रम नहीं', more: (n) => `+${n} और`,
            month: 'माह', week: 'सप्ताह', list: 'सूची',
            localeLabel: 'भाषा / प्रारूप', holidaysLabel: 'सार्वजनिक अवकाश',
            colors: 'रंग', sync: 'iSync', importEvent: 'आयात करें', addEvent: 'जोड़ें',
            colorsHeading: 'पृष्ठभूमि और दिन स्तंभ रंग', dayCols: 'दिन स्तंभ',
            bgLabel: 'कैलेंडर पृष्ठभूमि', resetAll: 'सभी शैलियाँ रीसेट करें',
            syncNow: 'अभी सिंक करें', addBtn: 'जोड़ें', holidayBadge: 'सार्वजनिक अवकाश',
            close: 'बंद करें', saving: 'सहेजा जा रहा है...', saved: 'सहेजा गया', error: 'त्रुटि',
            autosaveHint: '* चयन अपने आप सहेजे जाते हैं।',
            syncHint: '* Google या Apple कैलेंडर का निजी iCal URL उपयोग करें।'
        },
        'ar': {
            firstDay: 6, dir: 'rtl',
            today: 'اليوم', allDay: 'طوال اليوم', noEvents: 'لا توجد أحداث', more: (n) => `+${n} المزيد`,
            month: 'شهر', week: 'أسبوع', list: 'قائمة',
            localeLabel: 'اللغة / التنسيق', holidaysLabel: 'العطل الرسمية',
            colors: 'الألوان', sync: 'iSync', importEvent: 'استيراد', addEvent: 'إضافة حدث',
            colorsHeading: 'ألوان الخلفية وأعمدة الأيام', dayCols: 'أعمدة الأيام',
            bgLabel: 'خلفية التقويم', resetAll: 'إعادة ضبط الأنماط',
            syncNow: 'مزامنة الآن', addBtn: 'إضافة', holidayBadge: 'عطلة رسمية',
            close: 'إغلاق', saving: 'جارٍ الحفظ...', saved: 'تم الحفظ', error: 'خطأ',
            autosaveHint: '* يتم حفظ التغييرات تلقائياً.',
            syncHint: '* استخدم رابط iCal الخاص من تقويم Google أو Apple.'
        }
    };

    function getLocalePack(locale) {
        if (!locale) return LOCALE_PACKS['en-US'];
        const clean = String(locale).trim().replace('_', '-');
        if (LOCALE_PACKS[clean]) return LOCALE_PACKS[clean];
        const lower = clean.toLowerCase();
        const exactCi = Object.keys(LOCALE_PACKS).find((k) => k.toLowerCase() === lower);
        if (exactCi) return LOCALE_PACKS[exactCi];
        const base = lower.split('-')[0];
        const byBase = Object.keys(LOCALE_PACKS).find((k) => k.toLowerCase() === base || k.toLowerCase().startsWith(base + '-'));
        return LOCALE_PACKS[byBase] || LOCALE_PACKS['en-US'];
    }

    function getFcLocaleOptions(locale) {
        const p = getLocalePack(locale);
        return {
            locale: locale || 'en-US',
            firstDay: p.firstDay,
            direction: p.dir,
            buttonText: { today: p.today, month: p.month, week: p.week, list: p.list },
            allDayText: p.allDay,
            noEventsText: p.noEvents,
            moreLinkText: p.more,
        };
    }

    function _setText(id, val) {
        const el = document.getElementById(id);
        if (el && val !== undefined) el.textContent = val;
    }

    function applyLocale(locale) {
        const p = getLocalePack(locale);
        _setText('cal-lbl-locale', p.localeLabel);
        _setText('cal-lbl-holidays', p.holidaysLabel);
        _setText('cal-lbl-colors', p.colors);
        _setText('cal-lbl-sync', p.sync);
        _setText('cal-btn-month', p.month);
        _setText('cal-btn-week', p.week);
        _setText('cal-btn-list', p.list);
        _setText('cal-lbl-import', p.importEvent);
        _setText('cal-lbl-add-event', p.addEvent);
        _setText('cal-lbl-colors-heading', p.colorsHeading);
        _setText('cal-lbl-day-cols', p.dayCols);
        _setText('cal-lbl-reset-all', p.resetAll);
        _setText('btn-sync-now', p.syncNow);
        _setText('cal-lbl-add-sync', p.addBtn);
        _setText('cal-lbl-autosave-hint', p.autosaveHint);
        _setText('cal-lbl-sync-hint', p.syncHint);
        _setText('cal-lbl-saved-badge', p.saved);

        const s = window.hcal_state;
        if (s && s.calendar) {
            const opts = getFcLocaleOptions(locale);
            s.calendar.setOption('locale', opts.locale);
            s.calendar.setOption('firstDay', opts.firstDay);
            s.calendar.setOption('direction', opts.direction);
            s.calendar.setOption('buttonText', opts.buttonText);
            s.calendar.setOption('allDayText', opts.allDayText);
            s.calendar.setOption('noEventsText', opts.noEventsText);
            s.calendar.setOption('moreLinkText', opts.moreLinkText);
        }
        return p;
    }

    window.hcal = window.hcal || {};
    Object.assign(window.hcal, {
        LOCALE_PACKS,
        getLocalePack,
        getFcLocaleOptions,
        applyLocale,
    });
})();
