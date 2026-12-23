export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { randomUUID } from 'crypto';
import { connectToDatabase } from '@/lib/db-optimized';
import { getQuizRecommendation } from '@/data/quiz';
import { logger } from '@/lib/logger';

const QuizSchema = z.object({
  customer: z.object({
    name: z.string().max(120).optional().or(z.literal('')),
    email: z.string().email(),
  }),
  answers: z.object({
    support: z.string().min(1),
    productType: z.string().min(1),
    frequency: z.string().min(1),
    avoid: z.string().optional().default('none'),
  }),
});

export async function POST(request: NextRequest) {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = QuizSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { customer, answers } = parsed.data;
  const recommendation = getQuizRecommendation(answers);
  if (!recommendation) return NextResponse.json({ success:false, error:'No verified match' }, {status:422});
  const quizId = randomUUID();
  const now = new Date();
  const normalizedEmail = customer.email.toLowerCase().trim();

  try {
    const { db } = await connectToDatabase();
    await db.collection('quiz_results').insertOne({
      _id: quizId,
      customer: {
        name: customer.name?.trim() || null,
        email: normalizedEmail,
      },
      answers,
      recommendations: {
        primary: recommendation.primary.id,
        backup: recommendation.backup?.id ?? null,
        bundle: recommendation.bundle?.id ?? null,
        reason: recommendation.reason,
      },
      source: 'product_quiz',
      createdAt: now,
      updatedAt: now,
    });

    // A quiz save is not consent to create a marketing lead.
  } catch {
    logger.warn('Quiz', 'Could not confirm quiz persistence', { quizId });
    return NextResponse.json({success:false, error:'Could not confirm the save.'}, {status:503});
  }

  return NextResponse.json({ success: true, quizId, recommendation });
}
