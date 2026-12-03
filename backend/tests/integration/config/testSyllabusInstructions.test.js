import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

import { buildTestSyllabus } from '../../../src/utils/testSyllabusBuilder.js';
import { getStudentAssessment } from '../../../src/controllers/assessmentController.js';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('Test Syllabus Extraction & Student Instructions API', () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it('builds NEET subject-wise syllabus with Physics, Chemistry, Botany, Zoology, chapters and topics', () => {
    const syllabus = buildTestSyllabus({
      assessment: { id: 10, title: 'NEET Full Mock Test 01', test_type: 'NEET' },
      questions: [
        {
          id: 1,
          subject: 'Physics',
          chapter: 'Kinematics',
          topic: 'Projectile Motion',
          question_text: 'A ball is thrown at angle 45 degrees...',
          position: 1,
        },
        {
          id: 2,
          subject: 'Physics',
          chapter: 'Kinematics',
          topic: 'Relative Velocity',
          question_text: 'Rain falls vertically...',
          position: 2,
        },
        {
          id: 3,
          subject: 'Chemistry',
          chapter: 'Electrochemistry',
          topic: 'Nernst Equation',
          question_text: 'Calculate EMF of cell...',
          position: 3,
        },
        {
          id: 4,
          subject: 'Botany',
          chapter: 'Photosynthesis in Higher Plants',
          topic: 'C4 Cycle',
          question_text: 'Which plant shows Kranz anatomy?',
          position: 4,
        },
        {
          id: 5,
          subject: 'Zoology',
          chapter: 'Human Reproduction',
          topic: 'Spermatogenesis',
          question_text: 'Sertoli cells secrete...',
          position: 5,
        },
      ],
    });

    expect(syllabus.examType).toBe('NEET');
    expect(syllabus.source).toBe('questions');
    expect(syllabus.totalQuestions).toBe(5);
    expect(syllabus.subjects.map((s) => s.subject)).toEqual([
      'Physics',
      'Chemistry',
      'Botany',
      'Zoology',
    ]);

    const physics = syllabus.subjects[0];
    expect(physics.questionCount).toBe(2);
    expect(physics.chapters[0].name).toBe('Kinematics');
    expect(physics.chapters[0].topics).toEqual(['Projectile Motion', 'Relative Velocity']);

    const botany = syllabus.subjects[2];
    expect(botany.chapters[0].topics).toContain('C4 Cycle');

    // Verify no question stem leaks anywhere in syllabus output
    expect(JSON.stringify(syllabus)).not.toContain('A ball is thrown at angle 45 degrees');
  });

  it('builds JEE subject-wise syllabus with Physics, Chemistry, Mathematics', () => {
    const syllabus = buildTestSyllabus({
      assessment: { id: 11, title: 'JEE Main Mock Test 02', test_type: 'JEE' },
      questions: [
        {
          id: 11,
          subject: 'Mathematics',
          chapter: 'Straight Lines',
          topic: 'Slope and Intercept Form',
          subtopic: 'Angle Between Two Lines',
          question_text: 'Find the slope...',
          position: 1,
        },
        {
          id: 12,
          subject: 'Physics',
          chapter: 'Current Electricity',
          topic: 'Wheatstone Bridge',
          question_text: 'Find equivalent resistance...',
          position: 2,
        },
        {
          id: 13,
          subject: 'Chemistry',
          chapter: 'Chemical Bonding',
          topic: 'Hybridization',
          question_text: 'Hybridization of SF6...',
          position: 3,
        },
      ],
    });

    expect(syllabus.examType).toBe('JEE');
    expect(syllabus.subjects.map((s) => s.subject)).toEqual(['Physics', 'Chemistry', 'Mathematics']);
    const math = syllabus.subjects.find((s) => s.subject === 'Mathematics');
    expect(math.chapters[0].name).toBe('Straight Lines');
    expect(math.chapters[0].topics).toEqual(['Angle Between Two Lines', 'Slope and Intercept Form']);
  });

  it('falls back to tests.syllabus text for PDF-only tests without question rows', () => {
    const syllabus = buildTestSyllabus({
      assessment: { id: 12, title: 'NEET Unit Test 1 (PDF)' },
      questions: [],
      rawSyllabus: 'Physics: Kinematics, Laws of Motion | Chemistry: Atomic Structure | Botany: Cell Cycle',
    });

    expect(syllabus.source).toBe('test_syllabus');
    expect(syllabus.overview).toContain('Kinematics');
    expect(syllabus.subjects.map((s) => s.subject)).toEqual(['Physics', 'Chemistry', 'Botany']);
    expect(syllabus.subjects[0].chapters.map((c) => c.name)).toEqual(['Kinematics', 'Laws of Motion']);
  });

  it('getStudentAssessment returns syllabus_details with chapters and topics without leaking question stems', async () => {
    queryMock
      // 1. assessment query
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [
          {
            id: 77,
            title: 'NEET Diagnostic CBT 77',
            description: 'Mock exam',
            instructions: 'Be careful',
            duration_minutes: 180,
            passing_marks: 100,
            max_violations: 3,
            result_visible: true,
            is_published: true,
            test_type: 'NEET',
            raw_syllabus: 'Physics: Rotational Motion | Botany: Biological Classification',
            question_count: 2,
            total_marks: 8,
            attempt_status: null,
            attempt_id: null,
          },
        ],
      })
      // 2. invite check
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      // 3. enrollment check
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 1 }] })
      // 4. user batch/inst check
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ batch_id: null, institution_id: null }] })
      // 5. test_assignments check
      .mockResolvedValueOnce({ rowCount: 0, rows: [] })
      // 6. series_slug check
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ slug: 'neet-2027' }] })
      // 7. assessment_sections query
      .mockResolvedValueOnce({ rows: [{ id: 1, name: 'Physics', section_type: 'mcq', position: 1 }] })
      // 8. questions metadata query for syllabus builder
      .mockResolvedValueOnce({
        rows: [
          {
            id: 501,
            position: 1,
            subject: 'Physics',
            chapter: 'System of Particles and Rotational Motion',
            topic: 'Moment of Inertia',
            subtopic: 'Parallel Axis Theorem',
            question_text: 'SECRET_QUESTION_STEM_DO_NOT_LEAK',
          },
          {
            id: 502,
            position: 2,
            subject: 'Botany',
            chapter: 'Biological Classification',
            topic: 'Fungi',
            question_text: 'ANOTHER_SECRET_STEM',
          },
        ],
      });

    const req = {
      params: { id: '77' },
      user: { id: 9, email: 'student@example.com' },
    };
    const res = { json: vi.fn() };
    const next = vi.fn();

    await getStudentAssessment(req, res, next);
    await flush();

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledTimes(1);
    const payload = res.json.mock.calls[0][0];

    expect(payload.assessment.syllabus_details).toBeDefined();
    expect(payload.assessment.syllabus_details.examType).toBe('NEET');
    expect(payload.assessment.syllabus_details.subjects.map((s) => s.subject)).toEqual([
      'Physics',
      'Botany',
    ]);
    expect(payload.assessment.syllabus_details.subjects[0].chapters[0].topics).toEqual([
      'Moment of Inertia',
      'Parallel Axis Theorem',
    ]);
    expect(JSON.stringify(payload)).not.toContain('SECRET_QUESTION_STEM_DO_NOT_LEAK');
    expect(JSON.stringify(payload)).not.toContain('ANOTHER_SECRET_STEM');
  });
});
