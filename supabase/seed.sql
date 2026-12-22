-- =====================================================================
-- ProjectMate — reference data
--
-- Safe to run more than once: existing rows are left untouched
-- (ON CONFLICT DO NOTHING). To change a value later, edit the row in the
-- Supabase Table Editor, or write an UPDATE statement.
--
-- To retire a course/term/faculty without breaking existing groups, set
-- active_status = false instead of deleting the row.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Courses (UIU CSE and EEE)
-- course_code is the short name shown as a label; NULL when there is none.
-- Every course allows at most 5 members per group.
-- ---------------------------------------------------------------------
INSERT INTO courses (course_code, course_name, is_fydp, maximum_group_size) VALUES
  ('FYDP',   'Final Year Design Project',                   true,  5),
  ('AOOP',   'Advanced Object-Oriented Programming (AOOP)', false, 5),
  ('AI',     'Artificial Intelligence (AI)',                false, 5),
  (NULL,     'Biomedical Electronics',                      false, 5),
  (NULL,     'Chemistry',                                   false, 5),
  (NULL,     'Communication',                               false, 5),
  (NULL,     'Computer Networks',                           false, 5),
  (NULL,     'Control System',                              false, 5),
  ('DSA I',  'Data Structure and Algorithms I (DSA I)',     false, 5),
  ('DSA II', 'Data Structure and Algorithms II (DSA II)',   false, 5),
  ('DBMS',   'Database Management System (DBMS)',           false, 5),
  (NULL,     'Digital Communication',                       false, 5),
  (NULL,     'Digital Electronics',                         false, 5),
  ('DLD',    'Digital Logic Design (DLD)',                  false, 5),
  ('DSP',    'Digital Signal Processing (DSP)',             false, 5),
  (NULL,     'Electrical Circuits',                         false, 5),
  (NULL,     'Electrical Measurements',                     false, 5),
  (NULL,     'Electrical Wiring and Drafting',              false, 5),
  (NULL,     'Electronics',                                 false, 5),
  (NULL,     'Embedded System Design and Architecture',     false, 5),
  (NULL,     'Energy Conversion',                           false, 5),
  ('ICS',    'Introduction to Computer Systems (ICS)',      false, 5),
  (NULL,     'Microprocessor and Interfacing',              false, 5),
  (NULL,     'Microprocessor and Microcontroller',          false, 5),
  (NULL,     'Microprocessor Based System Design',          false, 5),
  (NULL,     'Microwave Engineering',                       false, 5),
  (NULL,     'Numerical Techniques',                        false, 5),
  ('OOP',    'Object-Oriented Programming (OOP)',           false, 5),
  ('OS',     'Operating Systems (OS)',                      false, 5),
  (NULL,     'Operation and Control of Power System',       false, 5),
  (NULL,     'Physics',                                     false, 5),
  (NULL,     'Power Electronics',                           false, 5),
  (NULL,     'Power System',                                false, 5),
  (NULL,     'Power System Protection',                     false, 5),
  (NULL,     'RF Engineering',                              false, 5),
  (NULL,     'Simulation',                                  false, 5),
  ('SE',     'Software Engineering (SE)',                   false, 5),
  ('SPL',    'Structured Programming Language (SPL)',       false, 5),
  ('SAD',    'System Analysis and Design (SAD)',            false, 5),
  (NULL,     'VLSI Design',                                 false, 5),
  (NULL,     'Research',                                    false, 5),
  (NULL,     'Competitive Programming',                     false, 5),
  (NULL,     'Hackathon',                                   false, 5),
  (NULL,     'Cyber',                                       false, 5),
  (NULL,     'Others',                                      false, 5)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Academic terms (trimesters)
-- start_date is used for ordering; the most recent active term that has
-- already started is pre-selected on the dashboard.
-- ---------------------------------------------------------------------
INSERT INTO academic_terms (term_name, start_date, active_status) VALUES
  ('Summer 2026', '2026-06-01', false),
  ('Fall 2026',   '2026-10-01', true),
  ('Spring 2027', '2027-01-15', true)
ON CONFLICT (term_name) DO NOTHING;

-- ---------------------------------------------------------------------
-- Faculty members, with their short codes
-- ---------------------------------------------------------------------
INSERT INTO faculties (faculty_name) VALUES
  ('Abdullah Ibne Masud Mahi (AIMM)'),
  ('Abrar Mahmud (ArMd)'),
  ('Abu Bakar Fahad (ABF)'),
  ('Abu Shafin Mohammad Mahdee Jameel (ASMMJ)'),
  ('Al-Sakib Khan Pathan (ASKP)'),
  ('Amit Bin Tariqul (ABT)'),
  ('Anika Tasnim Rodela (ATR)'),
  ('Anindya Hoque (AnHq)'),
  ('Arnab Bhattacharjee (ArBh)'),
  ('Ashraful Islam Paran (AIP)'),
  ('Asif Abrar (AsAr)'),
  ('Asif Ahmed Utsa (AAU)'),
  ('Asnuva Tanvin (AsTn)'),
  ('Azizur Rahman Anik (ARnA)'),
  ('Charles Aunkan Gomes (CAG)'),
  ('Dewan Md. Farid (DMF)'),
  ('Didarul Islam Didar (DID)'),
  ('Diniya Tahrin Bhuiyan (DTB)'),
  ('Fahim Hafiz (FaHa)'),
  ('Fairoz Anika (FzAn)'),
  ('Farhan Anan Himu (FAH)'),
  ('Fazlul Hoque (FHoq)'),
  ('Hafijul Hoque Chowdhury (HHCh)'),
  ('Hamudi Hasan Sonet (HHS)'),
  ('Hasan Sarwar (HS)'),
  ('Humaira Anzum Neha (HAN)'),
  ('Imran Hossain (IHn)'),
  ('Jannatun Noor Mukta (JNM)'),
  ('Jerin Hasan Priya (JHP)'),
  ('Kazi Abdun Noor (KAN)'),
  ('Kazi Fahim Tahmid (KFT)'),
  ('Liakat Omar Rihan (LOR)'),
  ('M. Fahmin Rahman (MFRn)'),
  ('Mahmudul Hasan (MahHsn)'),
  ('Md. Abid Hossain (AbHn)'),
  ('Md. Anowarul Abedin (MAnAn)'),
  ('Md. Benzir Ahmed (MBAd)'),
  ('Md. Enamul Haque (MEHq)'),
  ('Md. Foysal Ahamed (MFAd)'),
  ('Md. Golam Hossain (MGH)'),
  ('Md. Iqbal Bahar Chowdhury (IBC)'),
  ('Md. Kamruzzaman (MdK)'),
  ('Md. Mainul Islam (MMaIm)'),
  ('Md. Mehedi Hasan (MdMeHn)'),
  ('Md. Motaharul Islam (MdMIm)'),
  ('Md. Muhaiminul Islam Nafi (MMIN)'),
  ('Md. Muhyminul Haque (MdMH)'),
  ('Md. Mushfiqul Haque Omi (MHO)'),
  ('Md. Nure-Alam-Dipu (NAD)'),
  ('Md. Romizul Islam (MdRIm)'),
  ('Md. Saiful Azad (MdSAd)'),
  ('Md. Saiful Islam (MSIs)'),
  ('Md. Sajjad Hossain (MSdHn)'),
  ('Md. Shadman Aadeeb (MdShA)'),
  ('Md. Shafqat Talukder (MSTR)'),
  ('Md. Shohrab Hossain (MShH)'),
  ('Md. Siam (MdSam)'),
  ('Md. Suzauddola (MdSu)'),
  ('Md. Taky Shaharair (MTSh)'),
  ('Md. Tanvir Raihan (MTR)'),
  ('Md. Tarek Hasan (MdTH)'),
  ('Md. Zunaid-Ul-Alam (MZUA)'),
  ('Miftahul Sheikh (MfSh)'),
  ('Minhajul Bashir (MiBa)'),
  ('Mobaswirul Islam (MoIsm)'),
  ('Mofiz Mojib Haider (MMHr)'),
  ('Mohammad Johirul Islam (MdJI)'),
  ('Mohammad Mamun Elahi (ME)'),
  ('Mohammad Nurul Huda (MNH)'),
  ('Mohammad Shahriar Rahman (MdSR)'),
  ('Mohmmad Ali (MoA)'),
  ('Muhammad Anwarul Azim (MAnAm)'),
  ('Muhammad Nomani Kabir (MNK)'),
  ('Nabila Sabrin Sworna (NSS)'),
  ('Nahid Ferdous Aurna (NaFA)'),
  ('Nahin F. Siddiqui (NaFS)'),
  ('Novia Nurain (NN)'),
  ('Nusaiba Zaman Manifa (NZMa)'),
  ('Nusrat Jahan Tithi (NtJT)'),
  ('Ohidujjaman (Ojn)'),
  ('Pranta Biswas (PB)'),
  ('Rafid Nahiyan Farabi (RNF)'),
  ('Raiyan Janik Monir (RJM)'),
  ('Rakibul Hasan Rafi (RaHR)'),
  ('Rejwan Ahmed (ReAd)'),
  ('Riasat Azim (RtAm)'),
  ('Rizvan Jawad Ruhan (RJR)'),
  ('Rubaiya Rahtin Khan (RRK)'),
  ('S.M. Kausar Parvej (SMKP)'),
  ('Sadia Islam (SaIs)'),
  ('Saifullah Mahbub (SaMb)'),
  ('Sajid Ahmed Chowdhury (SdACh)'),
  ('Sajjad Ahmed (SdAh)'),
  ('Samin Sharaf Somik (SSSk)'),
  ('Saqif Kaisar (SaKar)'),
  ('Sarwat Amin (StA)'),
  ('Sayeem Been Zaman (SBZ)'),
  ('Sayem Shahad (SmSd)'),
  ('Shahil Yasar Haque (SYH)'),
  ('Shahriar Mahmud (ShMd)'),
  ('Sheikh Mohammed Al Hadi Elaf (SMAHE)'),
  ('Sherajul Arifin (ShArn)'),
  ('Shihab Ahmed (ShAhd)'),
  ('Shoib Ahmed Shourav (SAhSh)'),
  ('Siana Rizwan (SnRn)'),
  ('Sidratul Muntaha (SiMa)'),
  ('Sidratul Tanzila Tasmi (STT)'),
  ('Sudipto Mondal (SuMo)'),
  ('Suman Ahmmed (SA)'),
  ('Syed Abu Ammar Muhammad Zarif (SAMZ)'),
  ('Syed Samin Sadaf (SSSf)'),
  ('Taki Yashir (TY)'),
  ('Tanmoy Bipro Das (TBD)'),
  ('Tasmia Binte Sogir (TBS)'),
  ('Tasmin Sanjida (TaSa)'),
  ('Tasriad Ahmed Tias (TATs)'),
  ('Umama Rahman (UR)'),
  ('Zaara Zabeen Arpa (ZZA)'),
  ('Zobaer Ibn Razzaque (ZIR)')
ON CONFLICT (faculty_name) DO NOTHING;

-- ---------------------------------------------------------------------
-- FYDP supervisors: every active faculty member
-- ---------------------------------------------------------------------
INSERT INTO supervisors (supervisor_name, faculty_id)
SELECT faculty_name, id FROM faculties WHERE active_status
ON CONFLICT (supervisor_name) DO NOTHING;
