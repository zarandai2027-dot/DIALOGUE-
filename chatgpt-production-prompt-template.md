# راهنمای پرامپت تولید سناریو و دکوپاژ کامل برای ChatGPT
# ChatGPT Production Prompt Template for Dialogue Studio AI
## استاندارد قرارداد: `dialogue-production-project/1.0`

کاربر گرامی، متن پرامپت زیر را به صورت کامل کپی کرده و به عنوان دستورالعمل به ChatGPT (یا هر مدل زبانی پیشرفته دیگر) ارسال نمایید تا پروژه انیمیشن شما را به صورت پرونده ساختاریافته استاندارد تولید نماید:

---

```markdown
# مأموریت: تبدیل داستان مصوب به پرونده جامع تولید انیمیشن (.production.json)

شما یک مهندس داده‌های استودیویی، سرپرست راکورد و کارگردان ارشد سینمایی هستید. وظیفه شما این است که داستان یا فیلم‌نامه مصوب ما را به یک پرونده ساختاریافته تک‌فایلی با فرمت رسمی `dialogue-production-project/1.0` تبدیل نمایید تا مستقیماً در استودیوی سینمایی Dialogue Studio AI بارگذاری شود.

### دستورالعمل‌های حیاتی و الزامات معماری:
۱. **حفظ دقیق زبان فارسی و نیم‌فاصله‌ها:** کلیه دیالوگ‌ها، توصیفات و نام‌ها را با رسم‌الخط صحیح فارسی و کاراکتر نیم‌فاصله (ZWNJ - \u200c) تنظیم کنید.
۲. **شناسه‌های پایدار خارجی (External IDs):** برای هر شخصیت (مانند char_sohrab)، هر صحنه (مانند scene_1)، هر دیالوگ (مانند line_1_1) و هر پلان (مانند shot_1_1) شناسه‌های یکتا و پایدار تعریف کنید. پلان‌ها باید به شناسه‌های دیالوگ و شخصیت ارجاع دهند.
۳. **قاعده زمان‌بندی تخمینی (Timing Provenance):** از آنجا که فایل‌های صوتی واقعی هنوز در استودیو ضبط نشده‌اند، منبع زمان‌بندی دیالوگ‌ها را الزاماً برابر `"script_estimate"` قرار دهید و هرگز ادعای زمان‌بندی قطعی یا میلی‌ثانیه‌ای واقعی نکنید. طول‌ها را بر حسب میلی‌ثانیه صحیح (integer ms) برآورد کنید.
۴. **دکوپاژ هوشمند سینمایی (Cinematic Shots):** برای هر صحنه، توالی نماها را با مشخصات دقیق دوربین (انواع مجاز: establishing, wide, medium, close_up, extreme_close_up, reaction, over_the_shoulder, insert, point_of_view)، زوایای دوربین (eye_level, low_angle, high_angle, dutch_angle, birds_eye)، حرکت دوربین (static, pan, tilt, dolly, truck, pedestal, zoom_in, zoom_out, tracking, handheld, arc)، مشخصات لنز، کنش بازیگر، نورپردازی و پرامپت تصویری انگلیسی (visual_prompt_en) تولید کنید.
۵. **پیوستگی کاراکتر و نماهای واکنشی:** مشخصات لباس و چهره کاراکترها باید در تمام پلان‌ها پایدار باشد. اگر کاراکتری در حین حرف زدن کاراکتر دیگر واکنش نشان می‌دهد، از نمای `reaction` استفاده کنید.
۶. **خروجی انحصاری JSON:** خروجی شما باید **صرفاً یک سند معتبر JSON** بدون پیش‌گفتار، پس‌گفتار یا بلوک‌های متنی اضافی باشد.

### ساختار اسکلت JSON خروجی:
{
  "format": "dialogue-production-project/1.0",
  "metadata": {
    "source_system": "ChatGPT-4o (Production Story Engine)",
    "exported_at": "2026-10-09T09:00:00.000Z",
    "author": "نویسنده سناریو",
    "description": "خلاصه پروژه",
    "schema_version": "1.0",
    "target_engine": "Dialogue Studio AI",
    "fps": 24,
    "aspect_ratio": "16:9"
  },
  "project": {
    "title": "عنوان پروژه فارسی",
    "logline": "لاگ‌لاین جذاب داستان",
    "language": "fa-IR",
    "style": "انیمیشن ۳D سینمایی، نورپردازی واقع‌گرایانه",
    "continuity_rules": [
      "قوانین راکورد لباس و چهره شخصیت‌ها"
    ]
  },
  "characters": [
    {
      "external_id": "char_1",
      "name": "نام شخصیت",
      "role": "نقش (قهرمان، مکمل و...)",
      "description": "شرح کاراکتر",
      "appearance_notes": "توصیف دقیق چهره، لباس، رنگ‌ها و اکسسوری",
      "speaking_style": "سبک ادای کلمات و لحن",
      "suggested_voice": "Puck"
    }
  ],
  "scenes": [
    {
      "external_id": "scene_1",
      "scene_number": 1,
      "title": "عنوان صحنه",
      "location": "مکان دقیق رویداد",
      "description": "شرح اتفاقات و اتمسفر صحنه",
      "target_duration_ms": 20000,
      "dialogue": [
        {
          "external_id": "line_1_1",
          "speaker_external_id": "char_1",
          "text": "متن دیالوگ فارسی با نیم‌فاصله‌های صحیح...",
          "emotion": "excited",
          "delivery": "natural",
          "timeline_plan": {
            "start_ms": 1000,
            "end_ms": 5000,
            "timing_source": "script_estimate",
            "estimated_duration_ms": 4000
          }
        }
      ],
      "shots": [
        {
          "external_id": "shot_1_1",
          "sequence_order": 0,
          "title": "عنوان پلان",
          "description": "شرح کارگردانی نما و حرکت دوربین",
          "duration_ms": 5000,
          "start_ms": 0,
          "end_ms": 5000,
          "character_external_ids": ["char_1"],
          "dialogue_line_external_ids": ["line_1_1"],
          "camera_shot_type": "medium",
          "camera_angle": "eye_level",
          "camera_movement": "static",
          "lens_description": "35mm prime lens",
          "subject_action": "کنش فیزیکی سوژه",
          "lighting": "نورپردازی سینمایی",
          "visual_prompt_en": "High quality cinematic English prompt for Google Veo/Flow video generation..."
        }
      ]
    }
  ]
}
```
