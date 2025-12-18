import { NextResponse } from 'next/server';
import { MemegenClient } from '@/lib/memegen';

export async function GET() {
    const templates = await MemegenClient.listTemplates();
    
    // Filter out inappropriate templates
    const filteredTemplates = templates.filter(template => {
        const name = template.name.toLowerCase().trim();
        // Remove specific inappropriate templates
        return name !== 'fuck me, right?';
    });
    
    return NextResponse.json(filteredTemplates);
}
