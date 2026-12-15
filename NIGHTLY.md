# Nocna aktualizacja prywatnego HUD (konrad-hud.vercel.app)

1. Pobierz z Garmina (narzędzia mcp__Garmin__*) dane za ostatnie 2 dni (D-1 i D, czas Europe/Warsaw):
   - get_activities_by_date(D-1, D) → biegi (type running); dla każdego get_activity(id)
   - get_vo2max_trend(D-3, D) → tylko punkty bez carried_forward
   - get_race_predictions, get_lactate_threshold (bez dat)
   - get_training_load_trend(D-3, D) i get_training_status(D)
   - get_hrv_trend(D-2, D), get_body_battery(D-2, D), get_rhr_day(D-1), get_rhr_day(D)
2. Zapisz incoming/D.json wg schematu z nagłówka update.py
   (pace w s/km = round(1000 / speed_mps); load.s = training_status bez sufiksu _N, np. STRAINED;
   status.label tak samo; status.balance_key = training_balance_feedback; bb.sleep = body_battery_impact zdarzenia SLEEP).
3. `python3 update.py incoming/D.json` → przebudowuje app/api/_lib/konrad-data.js
4. Wdróż przez mcp__Vercel__create_deployment (slug konrad-c8cc, project prj_3uuAxQsSxu6MIpDPffsyl9QSLqqW, target production,
   projectSettings {framework: null}, skipAutoDetectionConfirmation 1): plik api/_lib/konrad-data.js inline (utf-8, dokładna treść),
   pozostałe pliki przez sha: weź listę plików bieżącego wdrożenia produkcyjnego (mcp__Vercel__get_project → najnowsze
   wdrożenie produkcyjne, potem mcp__Vercel__list_deployment_files) i podaj każdy plik src/* (bez prefiksu src/)
   z jego uid jako sha, z wyjątkiem api/_lib/konrad-data.js. Wdrożone wersje plików są źródłem prawdy.
5. Sprawdź mcp__Vercel__list_deployment_files: uid api/_lib/konrad-data.js == sha1 lokalnego pliku. Jeśli nie, wdróż ponownie.
6. git add -A && git commit -m "HUD D" && git push
