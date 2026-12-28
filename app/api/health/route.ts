import { certificationUrl, previewBinding } from '@/lib/commerce/preview-binding.mjs';
import { requestDatabase } from '@/lib/commerce/request-database.mjs';
/**
 * Health Check Endpoint
 * Used by CI/CD and monitoring to verify server is running
 */

import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db-optimized';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  version: string;
  uptime: number;
  checks: {
    server: boolean;
    database: boolean;
    databaseProvider: 'turso';
    memory: {
      used: number;
      total: number;
      percentage: number;
    };
  };
  errors?: string[];
}

export async function GET() {
  if (process.env.VERCEL_ENV==='preview' && process.env.DATABASE_PROVIDER==='turso') {
    let inquirySchema=false,staffSchema=false,menuSchema=false,isolatedDatabase=false, databaseConnected=false, squareSandbox=false;
    try {
      previewBinding();
      isolatedDatabase=true;
      const db=requestDatabase();
      const result=await db.execute('SELECT 1 AS n');
      databaseConnected=Number(result.rows[0]?.n)===1;
      const probe=async(sql:string)=>{try{await db.execute(sql);return true}catch{return false}};
      inquirySchema=await probe('SELECT id,request_hash,created_at,payload FROM tog_order_requests LIMIT 0');
      staffSchema=await probe('SELECT id,role,password_hash,is_active,session_version FROM tog_admin_users LIMIT 0')
        && await probe('SELECT id,action FROM tog_admin_audit LIMIT 0');
      menuSchema=await probe('SELECT id,updated_at FROM menus LIMIT 0');
    } catch { /* Keep isolated preview failures generic. */ }
    if(isolatedDatabase && process.env.SQUARE_ACCESS_TOKEN){
      try{
        const response=await fetch('https://connect.squareupsandbox.com/v2/locations',{
          headers:{Authorization:'Bearer '+process.env.SQUARE_ACCESS_TOKEN},redirect:'error',cache:'no-store',
          signal:AbortSignal.timeout(5000)
        });
        const data=response.ok?await response.json():null;
        squareSandbox=Array.isArray(data?.locations)&&data.locations.some((l:{status:string})=>l.status==='ACTIVE');
      }catch{/* No production fallback. */}
    }
    const checks={
      target: process.env.TURSO_STAGING_DATABASE_URL===certificationUrl,
      configured: Boolean(process.env.TURSO_STAGING_AUTH_TOKEN),
      staff: (process.env.JWT_SECRET?.length||0)>=32,
      sandbox: process.env.SQUARE_ENVIRONMENT==='sandbox' && process.env.SQUARE_MOCK_MODE!=='true',
      clean: ![process.env.MONGODB_URI,process.env.MONGO_URL,process.env.TURSO_DATABASE_URL,
        process.env.TURSO_AUTH_TOKEN,process.env.TOG_DISPOSABLE_REQUEST_DB].some(Boolean)
    };
    const inquiryReady=databaseConnected&&inquirySchema&&staffSchema&&checks.staff&&checks.clean&&checks.sandbox&&checks.target;
    const ready=inquiryReady&&menuSchema&&squareSandbox;
    return NextResponse.json({isolatedDatabase,databaseConnected,squareSandbox,ready,checks,
      inquirySchema,staffSchema,menuSchema,inquiryReady,revision:process.env.VERCEL_GIT_COMMIT_SHA},
      {status:ready?200:503,headers:{'Cache-Control':'private, no-store'}});
  }
  const startTime = Date.now();
  
  try {
    const errors: string[] = [];
    
    // Check database connection
    let databaseHealthy = false;
    try {
      const { db } = await connectToDatabase();
      await db.command({ ping: 1 });
      databaseHealthy = true;
    } catch (error) {
      errors.push('Database connectivity check failed');
    }
    
    // Get memory usage
    // Use rss as the denominator because it reflects the process's actual
    // memory footprint in the container. heapTotal/heapUsed naturally run
    // very close together after GC and produce false-positive "high memory"
    // alerts in serverless environments.
    const memoryUsage = process.memoryUsage();
    const totalMemory = memoryUsage.rss;
    const usedMemory = memoryUsage.heapUsed;
    const memoryPercentage = totalMemory > 0 ? Math.round((usedMemory / totalMemory) * 100) : 0;

    // Determine overall status
    // A failed database dependency is a failed readiness check, never an HTTP 200.
    let status: HealthStatus['status'] = 'healthy';
    if (!databaseHealthy) {
      status = 'unhealthy';
    }
    // Flag only when heapUsed is a large fraction of the process RSS. This
    // is a more realistic signal of memory pressure than heapUsed/heapTotal.
    if (memoryPercentage > 85) {
      if (databaseHealthy) status = 'degraded';
      errors.push(`High memory usage: ${memoryPercentage}%`);
    }
    
    const health: HealthStatus = {
      status,
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || '2.0.0',
      uptime: process.uptime(),
      checks: {
        server: true,
        database: databaseHealthy,
        databaseProvider: 'turso',
        memory: {
          used: Math.round(usedMemory / 1024 / 1024),
          total: Math.round(totalMemory / 1024 / 1024),
          percentage: Math.round((usedMemory / totalMemory) * 100)
        }
      }
    };
    
    if (errors.length > 0) {
      health.errors = errors;
    }
    
    const httpStatus = status === 'healthy' ? 200 : 503;
    
    return NextResponse.json(health, {
      status: httpStatus,
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Response-Time': `${Date.now() - startTime}ms`
      }
    });
  } catch (error) {
    // A failed readiness handler must fail closed.
    const health: HealthStatus = {
      status: 'unhealthy',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || '2.0.0',
      uptime: process.uptime(),
      checks: {
        server: true,
        database: false,
        databaseProvider: 'turso',
        memory: {
          used: 0,
          total: 0,
          percentage: 0
        }
      },
      errors: ['Health check failed']
    };
    
    return NextResponse.json(health, {
      status: 503,
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate'
      }
    });
  }
}
