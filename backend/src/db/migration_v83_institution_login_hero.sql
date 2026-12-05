-- Add customizable login portal banner/classroom hero image URL per institution
ALTER TABLE institutions
  ADD COLUMN IF NOT EXISTS login_hero_image_url TEXT;
