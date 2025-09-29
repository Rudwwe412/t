// HTML Utilities
class HTMLUtils {
    // Escape HTML to prevent XSS
    static escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // Safely set HTML content
    static setSafeHTML(element, html) {
        if (!element) return;
        element.innerHTML = html;
    }

    // Create element with safe attributes
    static createElement(tag, attributes = {}, content = '') {
        const element = document.createElement(tag);

        Object.keys(attributes).forEach(key => {
            if (key === 'onclick') {
                // For onclick, set as function reference, not string
                if (typeof attributes[key] === 'string') {
                    element.setAttribute('onclick', attributes[key]);
                } else {
                    element.addEventListener('click', attributes[key]);
                }
            } else {
                element.setAttribute(key, attributes[key]);
            }
        });

        if (content) {
            element.innerHTML = content;
        }

        return element;
    }
}

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = HTMLUtils;
}

// Make globally available
window.HTMLUtils = HTMLUtils;