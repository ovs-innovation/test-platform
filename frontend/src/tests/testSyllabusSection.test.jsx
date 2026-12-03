import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TestSyllabusSection from '../components/candidate/TestSyllabusSection.jsx';

describe('TestSyllabusSection (Instructions Screen)', () => {
  it('renders NEET subject-wise syllabus with Physics, Chemistry, Botany, Zoology, chapters and topics', () => {
    const html = renderToStaticMarkup(
      <TestSyllabusSection
        syllabusDetails={{
          examType: 'NEET',
          source: 'questions',
          overview: 'Complete NEET UG Mock covering Class 11 & 12 core units.',
          totalQuestions: 180,
          totalChapters: 4,
          totalTopics: 5,
          subjects: [
            {
              subject: 'Physics',
              questionCount: 45,
              chapters: [
                {
                  name: 'Kinematics',
                  questionCount: 15,
                  topics: ['Projectile Motion', 'Relative Velocity'],
                },
              ],
            },
            {
              subject: 'Chemistry',
              questionCount: 45,
              chapters: [{ name: 'Chemical Bonding', questionCount: 20, topics: ['Hybridization'] }],
            },
            {
              subject: 'Botany',
              questionCount: 45,
              chapters: [{ name: 'Cell Cycle and Cell Division', questionCount: 25, topics: ['Mitosis'] }],
            },
            {
              subject: 'Zoology',
              questionCount: 45,
              chapters: [{ name: 'Human Reproduction', questionCount: 22, topics: ['Spermatogenesis'] }],
            },
          ],
        }}
      />
    );

    expect(html).toContain('Test Syllabus');
    expect(html).toContain('NEET Subject-Wise Syllabus');
    expect(html).toContain('Physics');
    expect(html).toContain('Chemistry');
    expect(html).toContain('Botany');
    expect(html).toContain('Zoology');
    expect(html).toContain('Kinematics');
    expect(html).toContain('Projectile Motion');
    expect(html).toContain('Relative Velocity');
    expect(html).toContain('Chemical Bonding');
    expect(html).toContain('Hybridization');
    expect(html).toContain('Cell Cycle and Cell Division');
    expect(html).toContain('Human Reproduction');
    expect(html).toContain('Spermatogenesis');
  });

  it('renders JEE subject-wise syllabus including Mathematics', () => {
    const html = renderToStaticMarkup(
      <TestSyllabusSection
        syllabusDetails={{
          examType: 'JEE',
          source: 'questions',
          totalQuestions: 75,
          totalChapters: 3,
          totalTopics: 3,
          subjects: [
            {
              subject: 'Physics',
              questionCount: 25,
              chapters: [{ name: 'Electrostatics', questionCount: 25, topics: ['Gauss Law'] }],
            },
            {
              subject: 'Chemistry',
              questionCount: 25,
              chapters: [{ name: 'Thermodynamics', questionCount: 25, topics: ['Enthalpy'] }],
            },
            {
              subject: 'Mathematics',
              questionCount: 25,
              chapters: [{ name: 'Calculus', questionCount: 25, topics: ['Definite Integration'] }],
            },
          ],
        }}
      />
    );

    expect(html).toContain('JEE Subject-Wise Syllabus');
    expect(html).toContain('Mathematics');
    expect(html).toContain('Calculus');
    expect(html).toContain('Definite Integration');
  });

  it('renders graceful overview message when only fallback syllabus string exists', () => {
    const html = renderToStaticMarkup(
      <TestSyllabusSection
        syllabusDetails={{ examType: 'GENERAL', source: 'none', subjects: [] }}
        fallbackSyllabus="Complete NCERT Class 12 Full Revision"
      />
    );

    expect(html).toContain('Test Syllabus');
    expect(html).toContain('Complete NCERT Class 12 Full Revision');
  });
});
