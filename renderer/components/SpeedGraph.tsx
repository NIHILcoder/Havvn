/**
 * Speed Graph Component
 * 
 * Real-time visualization of download/upload speeds over time.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../utils/i18nContext';
import { formatSpeed } from '../utils/format-helpers';
import './SpeedGraph.css';

interface SpeedDataPoint {
    timestamp: number;
    download: number;
    upload: number;
}

interface SpeedGraphProps {
    downloadSpeed: number;
    uploadSpeed: number;
    historyLength?: number; // Number of data points to keep (default: 60)
    updateInterval?: number; // Update interval in ms (default: 1000)
    height?: number;
}

const padding = { top: 10, bottom: 20, left: 86, right: 10 };

export const SpeedGraph: React.FC<SpeedGraphProps> = ({
    downloadSpeed,
    uploadSpeed,
    historyLength = 60,
    updateInterval = 1000,
    height = 120,
}) => {
    const { t } = useTranslation();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [history, setHistory] = useState<SpeedDataPoint[]>([]);
    const speedRef = useRef({ download: downloadSpeed, upload: uploadSpeed });
    const [cursor, setCursor] = useState<{ x: number; fraction: number } | null>(null);
    const hoveredPoint = cursor && history[Math.round(cursor.fraction * (history.length - 1))];

    // Update speed ref whenever props change
    useEffect(() => {
        speedRef.current = { download: downloadSpeed, upload: uploadSpeed };
    }, [downloadSpeed, uploadSpeed]);

    // Add new data point on each update - FIXED: independent of speed changes
    useEffect(() => {
        const interval = setInterval(() => {
            setHistory(prev => {
                const newPoint: SpeedDataPoint = {
                    timestamp: Date.now(),
                    download: speedRef.current.download,
                    upload: speedRef.current.upload,
                };
                const updated = [...prev, newPoint];
                // Keep only the last N points
                return updated.slice(-historyLength);
            });
        }, updateInterval);

        return () => clearInterval(interval);
    }, [historyLength, updateInterval]); // Removed downloadSpeed, uploadSpeed from dependencies

    // Handle mouse movement for hover effect
    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!canvasRef.current || history.length < 2) return;

        const canvas = canvasRef.current;
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const graphWidth = rect.width - padding.left - padding.right;

        if (graphWidth <= 0 || x < padding.left || x > rect.width - padding.right) {
            setCursor(null);
            return;
        }

        setCursor({ x: x + canvas.offsetLeft, fraction: (x - padding.left) / graphWidth });
    };

    const handleMouseLeave = () => {
        setCursor(null);
    };

    // Draw the graph
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const pixelWidth = Math.round(rect.width * dpr), pixelHeight = Math.round(rect.height * dpr);
        if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
        if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const width = rect.width;
        const graphHeight = rect.height;
        const graphWidth = width - padding.left - padding.right;
        const drawHeight = graphHeight - padding.top - padding.bottom;

        // Clear canvas
        ctx.clearRect(0, 0, width, graphHeight);

        const palette = getComputedStyle(canvas);
        const gridColor = palette.getPropertyValue('--color-border-default');
        const labelColor = palette.getPropertyValue('--color-text-secondary');

        // Find max value for scaling with adaptive minimum
        const allSpeeds = history.length > 0 ? history.flatMap(p => [p.download, p.upload]) : [0];
        const maxSpeedInData = Math.max(...allSpeeds, 0);

        // Adaptive minimum scale based on actual data
        let minScale = 1024; // 1 KB/s default
        if (maxSpeedInData > 10 * 1024 * 1024) {
            minScale = 1024 * 1024; // 1 MB/s for high speeds
        } else if (maxSpeedInData > 1024 * 1024) {
            minScale = 100 * 1024; // 100 KB/s for medium speeds
        }

        const maxSpeed = Math.max(maxSpeedInData, minScale);

        // Smart rounding: round up to nice numbers
        let roundedMax: number;
        if (maxSpeed < 10 * 1024) {
            roundedMax = Math.ceil(maxSpeed / 1024) * 1024; // Round to nearest KB
        } else if (maxSpeed < 100 * 1024) {
            roundedMax = Math.ceil(maxSpeed / (10 * 1024)) * (10 * 1024); // Round to nearest 10 KB
        } else if (maxSpeed < 1024 * 1024) {
            roundedMax = Math.ceil(maxSpeed / (50 * 1024)) * (50 * 1024); // Round to nearest 50 KB
        } else if (maxSpeed < 10 * 1024 * 1024) {
            roundedMax = Math.ceil(maxSpeed / (1024 * 1024)) * (1024 * 1024); // Round to nearest MB
        } else {
            roundedMax = Math.ceil(maxSpeed / (5 * 1024 * 1024)) * (5 * 1024 * 1024); // Round to nearest 5 MB
        }

        // Draw grid
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;

        // Horizontal grid lines
        for (let i = 0; i <= 4; i++) {
            const y = padding.top + (drawHeight * i) / 4;
            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(width - padding.right, y);
            ctx.stroke();

            // Speed labels
            const speed = roundedMax * (1 - i / 4);
            ctx.fillStyle = labelColor;
            ctx.font = '10px system-ui';
            ctx.textAlign = 'right';
            ctx.fillText(formatSpeed(speed), padding.left - 5, y + 3);
        }

        // Draw lines only if we have data
        if (history.length < 2) {
            // Draw "No data" message
            ctx.fillStyle = labelColor;
            ctx.font = '12px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText(t('speedGraph.collectingData'), width / 2, graphHeight / 2);
            return;
        }

        // Check if there's any activity (not all zeros)
        const hasActivity = history.some(p => p.download > 0 || p.upload > 0);
        if (!hasActivity) {
            ctx.fillStyle = labelColor;
            ctx.font = '12px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText(t('speedGraph.noActivity'), width / 2, graphHeight / 2);
        }

        const drawLine = (data: number[], color: string, fillOpacity: number = 0.15) => {
            if (data.length < 2) return;

            ctx.save();

            // Enable anti-aliasing
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';

            ctx.beginPath();
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.5;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            // Calculate points
            const points: [number, number][] = data.map((value, index) => {
                const x = padding.left + (index / (data.length - 1)) * graphWidth;
                const y = padding.top + drawHeight - (value / roundedMax) * drawHeight;
                return [x, y];
            });

            // Draw smooth curve using quadratic Bézier curves
            if (points.length > 0) {
                ctx.moveTo(points[0][0], points[0][1]);

                for (let i = 1; i < points.length; i++) {
                    const prev = points[i - 1];
                    const curr = points[i];

                    if (i === 1) {
                        // First segment - just line
                        ctx.lineTo(curr[0], curr[1]);
                    } else {
                        // Smooth curve through midpoint
                        const midX = (prev[0] + curr[0]) / 2;
                        const midY = (prev[1] + curr[1]) / 2;
                        ctx.quadraticCurveTo(prev[0], prev[1], midX, midY);
                    }
                }

                // Draw last segment
                if (points.length > 1) {
                    const last = points[points.length - 1];
                    ctx.lineTo(last[0], last[1]);
                }
            }

            ctx.stroke();

            // Fill area underline
            if (points.length > 0) {
                const lastPoint = points[points.length - 1];
                const firstPoint = points[0];

                ctx.lineTo(lastPoint[0], padding.top + drawHeight);
                ctx.lineTo(firstPoint[0], padding.top + drawHeight);
                ctx.closePath();

                // Create gradient fill
                const gradient = ctx.createLinearGradient(0, padding.top, 0, padding.top + drawHeight);
                gradient.addColorStop(0, color);
                gradient.addColorStop(1, 'transparent');

                ctx.globalAlpha = fillOpacity;
                ctx.fillStyle = gradient;
                ctx.fill();
            }

            ctx.restore();
        };

        // Draw upload first (behind)
        drawLine(history.map(p => p.upload), palette.getPropertyValue('--color-status-upload'), 0.2);
        // Draw download on top
        drawLine(history.map(p => p.download), palette.getPropertyValue('--color-status-download'), 0.2);
    }, [history, height]);

    return (
        <div className="speed-graph expanded">
            <div className="speed-graph-header">
                <div className="speed-graph-stats">
                    <div className="speed-stat download">
                        <span className="speed-dot download" />
                        <span className="speed-label">↓</span>
                        <span className="speed-value">{formatSpeed(downloadSpeed)}</span>
                    </div>
                    <div className="speed-stat upload">
                        <span className="speed-dot upload" />
                        <span className="speed-label">↑</span>
                        <span className="speed-value">{formatSpeed(uploadSpeed)}</span>
                    </div>
                </div>
                <div className="speed-graph-legend-inline">
                    <span className="legend-item download">
                        <span className="legend-dot" /> {t('speedGraph.download')}
                    </span>
                    <span className="legend-item upload">
                        <span className="legend-dot" /> {t('speedGraph.upload')}
                    </span>
                </div>
            </div>

            <div
                className="speed-graph-canvas-container"
                style={{ height }}
                onMouseMove={handleMouseMove}
                onMouseLeave={handleMouseLeave}
            >
                <canvas ref={canvasRef} className="speed-graph-canvas" />

                {cursor && hoveredPoint && <>
                    <span className="speed-graph-cursor" style={{ left: cursor.x }} aria-hidden="true" />
                    <div
                        className="speed-graph-tooltip"
                        style={{ left: `clamp(0px, ${cursor.x}px - var(--tip-width) / 2, 100% - var(--tip-width))` }}
                    >
                        <div className="tooltip-row download">
                            <span className="tooltip-label">↓ {t('speedGraph.download')}:</span>
                            <span className="tooltip-value">{formatSpeed(hoveredPoint.download)}</span>
                        </div>
                        <div className="tooltip-row upload">
                            <span className="tooltip-label">↑ {t('speedGraph.upload')}:</span>
                            <span className="tooltip-value">{formatSpeed(hoveredPoint.upload)}</span>
                        </div>
                    </div>
                </>}
            </div>
        </div>
    );
};

// export default SpeedGraph;

