import React, {createContext, ReactNode, RefObject, useContext, useLayoutEffect, useMemo, useRef} from 'react';
import {Frames} from '@gravity-ui/icons';
import {Button, Icon, Tooltip} from '@gravity-ui/uikit';

import {DIFF_RECTS_VISIBILITY_KEY} from '@/constants';
import useLocalStorage from '@/static/hooks/useLocalStorage';
import type {CoordBounds} from 'looks-same';
import type {ImageSize} from '@/types';

interface HighlightProps {
    rects: CoordBounds[];
    referenceOffsetY?: number;
    referencePath: string;
    children: ReactNode;
}

const DiffRectContext = createContext<{path: string; referencePath: string; referenceOffsetY?: number} | null>(null);

export function DiffRectsButton(): ReactNode {
    const [visible, setVisible] = useLocalStorage(DIFF_RECTS_VISIBILITY_KEY, true);

    return (
        <Tooltip content={visible ? 'Hide diff highlights' : 'Show diff highlights'} placement="top" openDelay={0}>
            <Button view="outlined" selected={visible} aria-label="Diff highlights" qa="diff-highlights"
                onClick={(): void => setVisible(!visible)}>
                <Icon data={Frames}/>
            </Button>
        </Tooltip>
    );
}

export function DiffRectHighlights({rects, referencePath, referenceOffsetY, children}: HighlightProps): ReactNode {
    const [visible] = useLocalStorage(DIFF_RECTS_VISIBILITY_KEY, true);
    const overlay = useMemo(() => {
        const path = rects.map(({left, top, right, bottom}) =>
            `M${left} ${top}H${right + 1}V${bottom + 1}H${left}Z`
        ).join('');

        return {path, referencePath, referenceOffsetY};
    }, [rects, referencePath, referenceOffsetY]);

    return <DiffRectContext.Provider value={visible ? overlay : null}>
        {children}
    </DiffRectContext.Provider>;
}

interface OverlayProps {
    image: {path: string; size?: ImageSize};
    imageRef: RefObject<HTMLImageElement>;
}

export function DiffRectOverlay({image, imageRef}: OverlayProps): ReactNode {
    const overlay = useContext(DiffRectContext);
    const svgRef = useRef<SVGSVGElement>(null);

    useLayoutEffect(() => {
        const img = imageRef.current;
        const svg = svgRef.current;
        if (!img || !svg) {
            return;
        }

        // Some layouts leave space around the image. Follow its untransformed
        // layout box so the interactive viewer applies its pan and zoom once.
        const position = (): void => {
            svg.style.left = `${img.offsetLeft}px`;
            svg.style.top = `${img.offsetTop}px`;
            svg.style.width = `${img.offsetWidth}px`;
            svg.style.height = `${img.offsetHeight}px`;
        };
        position();
        const observer = new window.ResizeObserver(position);
        observer.observe(img);
        // Centering can move a fixed-size screenshot when its container changes.
        if (img.parentElement) {
            observer.observe(img.parentElement);
        }
        return () => observer.disconnect();
    }, [overlay, image.path, image.size, imageRef]);

    if (!overlay || !image.size) {
        return null;
    }
    const offsetY = image.path === overlay.referencePath ? overlay.referenceOffsetY : 0;
    return <svg ref={svgRef} aria-hidden="true" viewBox={`0 0 ${image.size.width} ${image.size.height}`}
        preserveAspectRatio="none" style={{position: 'absolute', pointerEvents: 'none'}}>
        <path d={overlay.path} transform={offsetY ? `translate(0 ${offsetY})` : undefined}
            fill="none" stroke="#e02020" strokeWidth="1" vectorEffect="non-scaling-stroke" />
    </svg>;
}
