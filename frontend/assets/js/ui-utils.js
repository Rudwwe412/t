/**
 * UI Utilities
 * Common UI helper functions for loading states, modals, notifications, etc.
 */

class UIUtils {
    /**
     * Show loading spinner in a container
     */
    static showLoading(containerId, text = 'Загрузка...') {
        const container = document.getElementById(containerId);
        if (!container) return;

        const spinner = container.querySelector('.loading-spinner') ||
                       document.createElement('div');

        if (!spinner.classList.contains('loading-spinner')) {
            spinner.className = 'loading-spinner';
            spinner.innerHTML = `
                <i class="fas fa-spinner fa-spin"></i>
                <span>${text}</span>
            `;
            container.appendChild(spinner);
        }

        spinner.style.display = 'flex';
    }

    /**
     * Hide loading spinner in a container
     */
    static hideLoading(containerId) {
        const container = document.getElementById(containerId);
        if (!container) return;

        const spinner = container.querySelector('.loading-spinner');
        if (spinner) {
            spinner.style.display = 'none';
        }
    }

    /**
     * Show error message in a container
     */
    static showError(containerId, message, onRetry = null) {
        const container = document.getElementById(containerId);
        if (!container) return;

        container.innerHTML = window.UIComponents.createErrorMessage(message, onRetry);
    }

    /**
     * Show empty state in a container
     */
    static showEmptyState(containerId, icon, title, subtitle = '') {
        const container = document.getElementById(containerId);
        if (!container) return;

        container.innerHTML = window.UIComponents.createEmptyState(icon, title, subtitle);
    }

    /**
     * Show notification toast
     */
    static showNotification(message, type = 'info', duration = 3000) {
        // Remove existing notification if any
        const existing = document.getElementById('notification-toast');
        if (existing) {
            existing.remove();
        }

        // Create notification element
        const notification = document.createElement('div');
        notification.id = 'notification-toast';
        notification.className = `notification notification-${type}`;

        // Icon based on type
        const icons = {
            success: 'fa-check-circle',
            error: 'fa-exclamation-circle',
            warning: 'fa-exclamation-triangle',
            info: 'fa-info-circle'
        };

        notification.innerHTML = `
            <i class="fas ${icons[type] || icons.info}"></i>
            <span>${message}</span>
        `;

        // Add to body
        document.body.appendChild(notification);

        // Trigger animation
        setTimeout(() => notification.classList.add('show'), 10);

        // Auto remove
        setTimeout(() => {
            notification.classList.remove('show');
            setTimeout(() => notification.remove(), 300);
        }, duration);
    }

    /**
     * Create and show modal
     */
    static showModal(title, content, options = {}) {
        const {
            modalId = 'generic-modal',
            onClose = null,
            closeOnBackdrop = true,
            width = 'normal' // 'normal', 'wide', 'full'
        } = options;

        // Remove existing modal with same ID
        const existing = document.getElementById(modalId);
        if (existing) {
            existing.remove();
        }

        // Create modal
        const modal = document.createElement('div');
        modal.id = modalId;
        modal.className = 'modal';

        if (closeOnBackdrop) {
            modal.onclick = (event) => {
                if (event.target === modal) {
                    this.closeModal(modalId, onClose);
                }
            };
        }

        const widthClass = width === 'wide' ? 'modal-content-wide' :
                          width === 'full' ? 'modal-content-full' : '';

        modal.innerHTML = `
            <div class="modal-content ${widthClass}">
                <div class="modal-header">
                    <h2>${title}</h2>
                    <button class="close-btn" onclick="window.UIUtils.closeModal('${modalId}', ${onClose ? onClose.toString() : null})">&times;</button>
                </div>
                <div class="modal-body">
                    ${content}
                </div>
            </div>
        `;

        document.body.appendChild(modal);
        return modal;
    }

    /**
     * Close modal
     */
    static closeModal(modalId, callback = null) {
        const modal = document.getElementById(modalId);
        if (modal) {
            modal.remove();
        }
        if (callback && typeof callback === 'function') {
            callback();
        }
    }

    /**
     * Confirm dialog
     */
    static confirm(message, onConfirm, onCancel = null) {
        const content = `
            <p style="margin-bottom: 24px; font-size: 16px;">${message}</p>
            <div style="display: flex; gap: 12px; justify-content: flex-end;">
                <button class="btn btn-outline" onclick="window.UIUtils.closeModal('confirm-modal'); ${onCancel ? onCancel.toString() + '()' : ''}">
                    Отмена
                </button>
                <button class="btn btn-primary" onclick="window.UIUtils.closeModal('confirm-modal'); ${onConfirm.toString()}()">
                    Подтвердить
                </button>
            </div>
        `;

        this.showModal('Подтверждение', content, {
            modalId: 'confirm-modal',
            closeOnBackdrop: false
        });
    }

    /**
     * Throttle function calls
     */
    static throttle(func, wait) {
        let timeout;
        let lastTime = 0;

        return function executedFunction(...args) {
            const now = Date.now();
            const timeSinceLastCall = now - lastTime;

            if (timeSinceLastCall >= wait) {
                func.apply(this, args);
                lastTime = now;
            } else {
                clearTimeout(timeout);
                timeout = setTimeout(() => {
                    func.apply(this, args);
                    lastTime = Date.now();
                }, wait - timeSinceLastCall);
            }
        };
    }

    /**
     * Debounce function calls
     */
    static debounce(func, wait) {
        let timeout;
        return function executedFunction(...args) {
            clearTimeout(timeout);
            timeout = setTimeout(() => func.apply(this, args), wait);
        };
    }

    /**
     * Animate elements with fade-in
     */
    static fadeIn(element, duration = 300) {
        element.style.opacity = 0;
        element.style.display = 'block';

        let start = null;
        const animate = (timestamp) => {
            if (!start) start = timestamp;
            const progress = timestamp - start;
            element.style.opacity = Math.min(progress / duration, 1);

            if (progress < duration) {
                requestAnimationFrame(animate);
            }
        };

        requestAnimationFrame(animate);
    }

    /**
     * Animate elements with fade-out
     */
    static fadeOut(element, duration = 300, callback = null) {
        element.style.opacity = 1;

        let start = null;
        const animate = (timestamp) => {
            if (!start) start = timestamp;
            const progress = timestamp - start;
            element.style.opacity = 1 - Math.min(progress / duration, 1);

            if (progress < duration) {
                requestAnimationFrame(animate);
            } else {
                element.style.display = 'none';
                if (callback) callback();
            }
        };

        requestAnimationFrame(animate);
    }

    /**
     * Scroll to element smoothly
     */
    static scrollTo(element, offset = 0) {
        const elementPosition = element.getBoundingClientRect().top;
        const offsetPosition = elementPosition + window.pageYOffset - offset;

        window.scrollTo({
            top: offsetPosition,
            behavior: 'smooth'
        });
    }

    /**
     * Copy text to clipboard
     */
    static async copyToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text);
            this.showNotification('Скопировано в буфер обмена', 'success');
            return true;
        } catch (err) {
            console.error('Failed to copy:', err);
            this.showNotification('Ошибка при копировании', 'error');
            return false;
        }
    }

    /**
     * Format date to Russian locale
     */
    static formatDate(date, options = {}) {
        const defaultOptions = {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            ...options
        };

        return new Date(date).toLocaleDateString('ru-RU', defaultOptions);
    }

    /**
     * Format date and time
     */
    static formatDateTime(date) {
        return new Date(date).toLocaleString('ru-RU', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    /**
     * Check if element is in viewport
     */
    static isInViewport(element) {
        const rect = element.getBoundingClientRect();
        return (
            rect.top >= 0 &&
            rect.left >= 0 &&
            rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
            rect.right <= (window.innerWidth || document.documentElement.clientWidth)
        );
    }

    /**
     * Lazy load images
     */
    static lazyLoadImages(container = document) {
        const images = container.querySelectorAll('img[data-src]');

        const imageObserver = new IntersectionObserver((entries, observer) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    const img = entry.target;
                    img.src = img.dataset.src;
                    img.removeAttribute('data-src');
                    observer.unobserve(img);
                }
            });
        });

        images.forEach(img => imageObserver.observe(img));
    }

    /**
     * Generate unique ID
     */
    static generateId(prefix = 'id') {
        return `${prefix}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    }

    /**
     * Sanitize HTML string
     */
    static sanitizeHTML(str) {
        const temp = document.createElement('div');
        temp.textContent = str;
        return temp.innerHTML;
    }

    /**
     * Parse URL parameters
     */
    static getUrlParams() {
        return Object.fromEntries(new URLSearchParams(window.location.search));
    }

    /**
     * Update URL without page reload
     */
    static updateUrl(params, replace = false) {
        const url = new URL(window.location);

        Object.keys(params).forEach(key => {
            if (params[key] === null || params[key] === undefined) {
                url.searchParams.delete(key);
            } else {
                url.searchParams.set(key, params[key]);
            }
        });

        if (replace) {
            window.history.replaceState({}, '', url);
        } else {
            window.history.pushState({}, '', url);
        }
    }
}

// Export to window
window.UIUtils = UIUtils;