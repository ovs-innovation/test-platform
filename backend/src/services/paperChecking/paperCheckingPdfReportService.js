import PDFDocument from 'pdfkit';
import { buildStudentPaperCheckingReport } from './paperCheckingReportBuilder.js';

function ensureSpace(doc, minY = 710) {
  if (doc.y > minY) doc.addPage();
}

/**
 * Generates an official Paper Checking evaluation report PDF buffer using pdfkit.
 * Only invoked after Institution Admin has approved the report.
 */
export function generatePaperCheckingReportPdf({
  institution = {},
  job = {},
  student = null,
  batch = null,
  questions = [],
  evaluations = [],
  reportPayload = null,
}) {
  return new Promise((resolve, reject) => {
    try {
      const report =
        reportPayload && reportPayload.metrics
          ? reportPayload
          : buildStudentPaperCheckingReport({ job, student, batch, questions, evaluations });

      const doc = new PDFDocument({ size: 'A4', margin: 45 });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const m = report.metrics || {};

      // Header
      doc.fontSize(18).font('Helvetica-Bold').fillColor('#0F172A')
        .text(institution.name || 'Institution Student Evaluation Report');
      doc.fontSize(10).font('Helvetica').fillColor('#475569')
        .text(`Exam: ${report.exam?.exam_name || job.exam_name || '-'}  |  Subject: ${report.exam?.subject || job.subject || '-'}  |  Paper: ${report.exam?.paper_title || job.paper_title || '-'}`);
      doc.moveDown(0.5);
      doc.strokeColor('#CBD5E1').lineWidth(1).moveTo(45, doc.y).lineTo(550, doc.y).stroke();
      doc.moveDown(0.8);

      // Candidate & Approval Metadata
      doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Candidate & Verification Details');
      doc.fontSize(9.5).font('Helvetica');
      doc.text(`Student: ${student?.name || report.student?.name || 'Unassigned'} (${student?.roll_number || job.detected_roll_number || 'No Roll No.'})`);
      doc.text(`Batch: ${batch?.batch_name || batch?.name || report.student?.batch_name || 'General'}`);
      doc.text(`Report Status: ${String(job.report_status || 'approved').toUpperCase()}  |  Approved At: ${job.approved_at ? new Date(job.approved_at).toLocaleString() : 'Verified'}`);
      doc.moveDown(0.8);

      // Performance Metrics Box
      doc.fontSize(12).font('Helvetica-Bold').fillColor('#1E40AF')
        .text(`Score: ${m.marks_earned ?? 0} / ${m.maximum_marks ?? 0} (${m.score_percentage ?? 0}%)`);
      doc.fillColor('#0F172A').fontSize(9.5).font('Helvetica')
        .text(`Attempt Rate: ${m.attempt_rate ?? 0}% (${m.attempted_questions ?? 0}/${m.total_questions ?? 0})  |  Accuracy (Fully Correct / Attempted): ${m.accuracy_percentage ?? 0}% (${m.fully_correct_count ?? 0}/${m.attempted_questions ?? 0})`);
      doc.text(`Partial-Credit Answers: ${m.partial_credit_count ?? 0}  |  Incorrect: ${m.wrong_count ?? 0}  |  Unanswered: ${m.unanswered_questions ?? 0}`);
      doc.fontSize(8.5).fillColor('#64748B').text(m.time_management_note || 'Time management is not inferred from handwritten answer sheets.');
      doc.moveDown(0.8);

      // Subject-Wise Summary
      if (Array.isArray(report.subject_summary) && report.subject_summary.length > 0) {
        ensureSpace(doc);
        doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Subject-Wise Summary');
        doc.moveDown(0.3);
        for (const s of report.subject_summary) {
          doc.fontSize(9).font('Helvetica').fillColor('#1E293B')
            .text(`${s.subject}: ${s.marks_earned}/${s.maximum_marks} (${s.score_percentage}%)  |  Attempted: ${s.attempted_questions}/${s.total_questions} (${s.attempt_rate}%)  |  Fully Correct Accuracy: ${s.accuracy_percentage}%  |  Partial Credit: ${s.partial_credit_count}`);
        }
        doc.moveDown(0.7);
      }

      // Verified Topic/Chapter Analysis
      ensureSpace(doc);
      doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Verified Topic / Chapter Analysis');
      doc.moveDown(0.25);
      if (Array.isArray(report.topic_analysis) && report.topic_analysis.length > 0) {
        for (const t of report.topic_analysis) {
          doc.fontSize(9).font('Helvetica').fillColor('#1E293B')
            .text(`${t.subject} - ${t.topic}: ${t.marks_earned}/${t.maximum_marks} (${t.score_percentage}%) across ${t.question_numbers.join(', ')}`);
        }
      } else {
        doc.fontSize(8.5).font('Helvetica').fillColor('#64748B')
          .text(report.topic_analysis_note || 'Topic/chapter analysis hidden: insufficient verified mappings.');
      }
      doc.moveDown(0.8);

      // Question-Wise Breakdown
      ensureSpace(doc);
      doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Question-Wise Evaluation');
      doc.moveDown(0.3);
      for (const q of report.question_breakdown || []) {
        ensureSpace(doc, 700);
        doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#0F172A')
          .text(`Q${q.question_number} [${q.subject}${q.topic ? ` · ${q.topic}` : ''}] — ${q.awarded_marks}/${q.max_marks} (${String(q.status).toUpperCase()})`);
        doc.fontSize(8.5).font('Helvetica').fillColor('#334155')
          .text(`Student Answer: ${String(q.student_answer || '(blank)').slice(0, 280)}`);
        if (q.expected_answer) {
          doc.fontSize(8.5).fillColor('#0F766E').text(`Expected Answer: ${String(q.expected_answer).slice(0, 250)}`);
        }
        if (Array.isArray(q.rubric_points) && q.rubric_points.length > 0) {
          const rStr = q.rubric_points.map((r) => `${r.description} [${r.status || 'checked'}: ${r.awarded_marks ?? 0}/${r.max_marks}]`).join(' | ');
          doc.fontSize(8).fillColor('#475569').text(`Rubric: ${rStr}`);
        }
        if (q.step_evaluation && typeof q.step_evaluation === 'object') {
          const sStr = Object.entries(q.step_evaluation).map(([k, v]) => `${k}: ${v.awarded_marks}/${v.max_marks}`).join(', ');
          doc.fontSize(8).fillColor('#475569').text(`Steps: ${sStr}`);
        }
        if (Array.isArray(q.line_by_line_checks) && q.line_by_line_checks.length > 0) {
          for (const ln of q.line_by_line_checks.slice(0, 8)) {
            const sym = ln.status === 'correct' ? '[OK]' : ln.status === 'partial' ? '[PARTIAL]' : ln.status === 'incorrect' ? '[X]' : '[NOTE]';
            doc.fontSize(7.5).fillColor('#334155')
              .text(`  L${ln.line_no || ''} ${sym} ${String(ln.student_line || '').slice(0, 120)}${ln.comment ? ` — ${ln.comment}` : ''} (${ln.marks_awarded ?? 0}/${ln.max_marks ?? 0})`);
          }
        }
        doc.moveDown(0.4);
      }

      // Per-Mistake Analysis
      if (Array.isArray(report.mistakes_breakdown) && report.mistakes_breakdown.length > 0) {
        ensureSpace(doc, 680);
        doc.moveDown(0.4);
        doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Detailed Mistake Analysis');
        doc.moveDown(0.3);
        for (const errItem of report.mistakes_breakdown) {
          ensureSpace(doc, 690);
          doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#B91C1C')
            .text(`Q${errItem.question_number} (${errItem.subject}) — ${errItem.awarded_marks}/${errItem.max_marks} marks`);
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B')
            .text(`Where it went wrong: ${errItem.where_went_wrong}`);
          doc.text(`Correct method / steps: ${errItem.correct_method_steps}`);
          doc.fillColor('#1D4ED8').text(`Concept to revise: ${errItem.concept_to_revise}`);
          doc.moveDown(0.4);
        }
      }

      // Strengths, Priority Topics, Study Plan, What to Avoid
      ensureSpace(doc, 680);
      doc.moveDown(0.3);
      doc.fillColor('#0F172A').fontSize(11).font('Helvetica-Bold').text('Strengths, Priority Topics & Study Plan');
      doc.moveDown(0.25);

      if (report.verified_strengths?.length > 0) {
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#047857').text('Verified Strengths:');
        for (const st of report.verified_strengths) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`• ${st.area}: ${st.evidence}`);
        }
        doc.moveDown(0.3);
      }

      if (report.priority_topics?.length > 0) {
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#B45309').text('Priority Topics:');
        for (const pt of report.priority_topics) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`• ${pt.topic} (${pt.reason})`);
        }
        doc.moveDown(0.3);
      }

      if (report.what_to_learn_more?.length > 0) {
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#0F766E').text('What to Learn More:');
        for (const lm of report.what_to_learn_more) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`• ${lm.topic}${lm.reason ? `: ${lm.reason}` : ''}`);
        }
        doc.moveDown(0.3);
      }

      if (report.next_step_study_plan?.length > 0) {
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#1E40AF').text('Next-Step Study Plan:');
        for (const sp of report.next_step_study_plan) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`${sp.step}. ${sp.focus}: ${sp.action}`);
        }
        doc.moveDown(0.3);
      }

      if (report.what_to_avoid_next_time?.length > 0) {
        ensureSpace(doc, 700);
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#7C3AED').text('What to Avoid Next Time:');
        for (const tip of report.what_to_avoid_next_time) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`• ${tip.advice}`);
        }
        doc.moveDown(0.3);
      }

      if (report.teacher_remarks) {
        doc.fontSize(9).font('Helvetica-Bold').fillColor('#334155').text('Evaluator / Mentor Remarks:');
        doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(report.teacher_remarks);
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
